import { Bar, StrategyParamRanges, StrategyParams } from '@shared';
import {
  AutoParamsTickerMetrics,
  BacktestPoolBatch,
  BacktestPoolResultType,
  BacktestPoolTask,
  BacktestPoolTaskResult,
  BacktestPoolTicker,
  BacktestPoolWorkerMessage,
  BacktestPoolWorkerSizing,
} from '@interfaces';
import { EventEmitter, once } from 'events';
import * as os from 'os';
import * as path from 'path';
import { Writable } from 'stream';
import { Worker } from 'worker_threads';
import Base from '../../base';
import executionContext from '../../execution-context';
import AutoParams from '../auto-params/auto-params';
import { countSharedTickerBars, createSharedTicker } from './shared-ticker';
import { countBars } from '@utils';

export default class BacktestPool extends Base {
  private readonly MAX_WORKER_COUNT = Math.max(1, os.cpus().length - 2); // reserve 2 cores for MongoDB/OS
  private readonly FREE_MEMORY_SHARE = 0.85;
  private readonly PEAK_HEAP_BYTES_PER_BAR = 1330; // measured with the most memory-hungry strategy on 100k bars
  private readonly WORKER_HEAP_HEADROOM = 1.5;
  private readonly tickers: BacktestPoolTicker[];
  /** every combo walks all bars twice, once for the signals and once for the backtest */
  private readonly stepsPerBacktest: number;

  constructor(
    tickers: Bar[][],
    private readonly strategyModulePath: string,
    private readonly commission: number,
  ) {
    super();
    this.stepsPerBacktest = 2 * countBars(tickers);
    this.tickers = tickers.map((bars: Bar[]) => createSharedTicker(bars));
  }

  /** every ticker's bars after its backtest as one JSON line, in the order of the tickers, each as soon as it and the ones before it are done */
  public async runBacktests(params: StrategyParams | undefined, output: Writable, autoParamsRanges?: StrategyParamRanges): Promise<void> {
    const autoParams = new AutoParams();
    const combinations: StrategyParams[] = autoParamsRanges ? autoParams.getCombinations(autoParamsRanges) : [];

    /** every phase counts one step per bar it walks, so their shares of the progress bar fall out of the work they actually do */
    this.startProgress((combinations.length + 1) * this.stepsPerBacktest);

    try {
      if (autoParamsRanges) {
        const tickerMetrics: AutoParamsTickerMetrics[][] = await this.getTickerMetricsPerParams(combinations);
        params = autoParams.getBestParams(combinations, tickerMetrics);
      }

      if (!params) throw new Error('Missing strategy params');
      await this.streamBacktestBars(params, output);
    } finally {
      this.endProgress();
    }
  }

  /** the metrics of every ticker for every params, in the order of the params and the tickers */
  private async getTickerMetricsPerParams(paramsList: StrategyParams[]): Promise<AutoParamsTickerMetrics[][]> {
    const batch: BacktestPoolBatch = this.createBatch(paramsList, BacktestPoolResultType.Metrics);
    const tickerMetrics: AutoParamsTickerMetrics[] = [];

    try {
      this.startWorkers(batch);

      for (let taskIndex = 0; taskIndex < batch.tasks.length; taskIndex++) {
        const result: BacktestPoolTaskResult = await this.waitForResult(batch, taskIndex);
        tickerMetrics.push(result.metrics!);
      }
    } finally {
      await this.terminateWorkers(batch);
    }

    const tickerCount: number = this.tickers.length;
    return paramsList.map((_params: StrategyParams, i: number) => tickerMetrics.slice(i * tickerCount, (i + 1) * tickerCount));
  }

  private async streamBacktestBars(params: StrategyParams, output: Writable): Promise<void> {
    const batch: BacktestPoolBatch = this.createBatch([params], BacktestPoolResultType.BarsLine);

    try {
      this.startWorkers(batch);

      for (let taskIndex = 0; taskIndex < batch.tasks.length; taskIndex++) {
        const result: BacktestPoolTaskResult = await this.waitForResult(batch, taskIndex);
        const canWriteMore: boolean = output.write(result.barsLine!);
        if (!canWriteMore) await this.waitForEvent(batch, output, 'drain');
      }
    } finally {
      await this.terminateWorkers(batch);
    }
  }

  private createBatch(paramsList: StrategyParams[], resultType: BacktestPoolResultType): BacktestPoolBatch {
    const tasks: BacktestPoolTask[] = [];

    for (const params of paramsList) {
      for (let tickerIndex = 0; tickerIndex < this.tickers.length; tickerIndex++) {
        tasks.push({ tickerIndex, params, resultType });
      }
    }

    const workerFailure = new AbortController();

    return {
      tasks,
      nextTaskIndex: 0,
      workers: [],
      taskIndexByWorker: new Map(),
      finishedResults: new Map(),
      events: new EventEmitter(),
      workerFailure,
      signal: AbortSignal.any([executionContext.signal, workerFailure.signal]),
    };
  }

  private startWorkers(batch: BacktestPoolBatch): void {
    batch.signal.throwIfAborted();
    const { workerCount, heapLimitMb } = this.calcWorkerCountAndHeapLimit(batch.tasks.length);

    for (let i = 0; i < workerCount; i++) {
      const worker: Worker = this.startWorker(heapLimitMb, batch);
      batch.workers.push(worker);
      this.sendNextTask(worker, batch);
    }
  }

  // V8 lets a heap grow up to its limit before it collects garbage, so each worker gets a limit and the free memory is split by it.
  private calcWorkerCountAndHeapLimit(taskCount: number): BacktestPoolWorkerSizing {
    const memoryBudgetMb: number = (os.freemem() * this.FREE_MEMORY_SHARE) / 2 ** 20;
    const largestTickerBarCount: number = Math.max(...this.tickers.map((ticker: BacktestPoolTicker) => countSharedTickerBars(ticker)));
    const workerHeapMb: number = (largestTickerBarCount * this.PEAK_HEAP_BYTES_PER_BAR * this.WORKER_HEAP_HEADROOM) / 2 ** 20;
    const workersInMemory: number = Math.max(1, Math.floor(memoryBudgetMb / workerHeapMb));
    const workerCount: number = Math.min(this.MAX_WORKER_COUNT, workersInMemory, taskCount);
    const heapLimitMb: number = Math.floor(memoryBudgetMb / workerCount);
    return { workerCount, heapLimitMb };
  }

  private startWorker(heapLimitMb: number, batch: BacktestPoolBatch): Worker {
    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { tickers: this.tickers, strategyModulePath: this.strategyModulePath, commission: this.commission },
      resourceLimits: { maxOldGenerationSizeMb: heapLimitMb },
    });

    worker.on('message', (message: BacktestPoolWorkerMessage) => this.handleWorkerMessage(worker, message, batch));
    worker.once('error', (err) => batch.workerFailure.abort(err));

    worker.once('exit', (code) => {
      if (batch.taskIndexByWorker.has(worker)) batch.workerFailure.abort(new Error(`Worker exited with code ${code}`));
    });

    return worker;
  }

  private sendNextTask(worker: Worker, batch: BacktestPoolBatch): void {
    if (batch.nextTaskIndex < batch.tasks.length) {
      const taskIndex: number = batch.nextTaskIndex++;
      batch.taskIndexByWorker.set(worker, taskIndex);
      worker.postMessage(batch.tasks[taskIndex]);
    }
  }

  private handleWorkerMessage(worker: Worker, message: BacktestPoolWorkerMessage, batch: BacktestPoolBatch): void {
    const taskIndex: number | undefined = batch.taskIndexByWorker.get(worker);
    if (taskIndex === undefined) return;
    if (message.steps) this.addProgress(message.steps);

    if ('error' in message) {
      batch.workerFailure.abort(message.error);
    } else if (message.metrics || message.barsLine) {
      batch.taskIndexByWorker.delete(worker);
      batch.finishedResults.set(taskIndex, message);
      batch.events.emit('finished');
      this.sendNextTask(worker, batch);
    }
  }

  private async waitForResult(batch: BacktestPoolBatch, taskIndex: number): Promise<BacktestPoolTaskResult> {
    let result: BacktestPoolTaskResult | undefined = batch.finishedResults.get(taskIndex);

    while (result === undefined) {
      await this.waitForEvent(batch, batch.events, 'finished');
      result = batch.finishedResults.get(taskIndex);
    }

    batch.signal.throwIfAborted();
    batch.finishedResults.delete(taskIndex);
    return result;
  }

  private async waitForEvent(batch: BacktestPoolBatch, emitter: EventEmitter, event: string): Promise<void> {
    try {
      await once(emitter, event, { signal: batch.signal });
    } catch (err) {
      batch.workerFailure.signal.throwIfAborted();
      throw err;
    }
  }

  private async terminateWorkers(batch: BacktestPoolBatch): Promise<void> {
    batch.taskIndexByWorker.clear();
    await Promise.all(batch.workers.map((worker) => worker.terminate()));
  }
}
