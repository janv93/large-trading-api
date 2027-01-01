import { Bars, encodeBars, FrameType, StrategyParamRanges, StrategyParams } from '@shared';
import {
  AutoParamsTickerMetrics,
  BacktestPoolBatch,
  BacktestPoolResultType,
  BacktestPoolTask,
  BacktestPoolTaskResult,
  BacktestPoolWorkerMessage,
  TickPatterns,
} from '@interfaces';
import { EventEmitter, once } from 'events';
import * as os from 'os';
import * as path from 'path';
import { Writable } from 'stream';
import { Worker } from 'worker_threads';
import Base from '../../base';
import executionContext from '../../execution-context';
import AutoParams from '../auto-params/auto-params';
import { getTickPatterns } from '../tick-simulation/tick-patterns';
import { countBars, writeFrame } from '@utils';

export default class BacktestPool extends Base {
  private readonly MAX_WORKER_COUNT = Math.max(1, os.cpus().length - 2); // reserve 2 cores for MongoDB/OS
  private readonly FREE_MEMORY_SHARE = 0.85;
  private readonly PEAK_WORKER_MEMORY_MB = 150; // measured with the most memory-hungry strategy on 100k bars
  private readonly WORKER_MEMORY_HEADROOM = 1.5;
  private readonly encodedTickers: Uint8Array[];
  private readonly tickPatterns?: TickPatterns;
  private readonly stepsPerBacktest: number;

  constructor(
    tickers: Bars[],
    private readonly strategyModulePath: string,
    private readonly commission: number,
    private readonly autoParamsIncludeTradingCosts: boolean,
    simulateTicks: boolean,
  ) {
    super();
    this.stepsPerBacktest = countBars(tickers);
    if (simulateTicks) this.tickPatterns = getTickPatterns(tickers[0].timeframe);
    this.encodedTickers = tickers.map((bars: Bars) => this.createSharedCopy(encodeBars(bars)));
  }

  /** every ticker's bars after its backtest as one frame, in the order of the tickers, each as soon as it and the ones before it are done */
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

  private createSharedCopy(bytes: Uint8Array): Uint8Array {
    const sharedCopy = new Uint8Array(new SharedArrayBuffer(bytes.length));
    sharedCopy.set(bytes);
    return sharedCopy;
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

    const tickerCount: number = this.encodedTickers.length;
    return paramsList.map((_params: StrategyParams, i: number) => tickerMetrics.slice(i * tickerCount, (i + 1) * tickerCount));
  }

  private async streamBacktestBars(params: StrategyParams, output: Writable): Promise<void> {
    const batch: BacktestPoolBatch = this.createBatch([params], BacktestPoolResultType.Bars);

    try {
      this.startWorkers(batch);

      for (let taskIndex = 0; taskIndex < batch.tasks.length; taskIndex++) {
        const result: BacktestPoolTaskResult = await this.waitForResult(batch, taskIndex);
        const canWriteMore: boolean = writeFrame(output, FrameType.Bars, result.encodedBars!);
        if (!canWriteMore) await this.waitForEvent(batch, output, 'drain');
      }
    } finally {
      await this.terminateWorkers(batch);
    }
  }

  private createBatch(paramsList: StrategyParams[], resultType: BacktestPoolResultType): BacktestPoolBatch {
    const tasks: BacktestPoolTask[] = [];

    for (const params of paramsList) {
      for (let tickerIndex = 0; tickerIndex < this.encodedTickers.length; tickerIndex++) {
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
    const workerCount: number = this.calcWorkerCount(batch.tasks.length);

    for (let i = 0; i < workerCount; i++) {
      const worker: Worker = this.startWorker(batch);
      batch.workers.push(worker);
      this.sendNextTask(worker, batch);
    }
  }

  private calcWorkerCount(taskCount: number): number {
    const memoryBudgetMb: number = (os.freemem() * this.FREE_MEMORY_SHARE) / 2 ** 20;
    const workerMemoryMb: number = this.PEAK_WORKER_MEMORY_MB * this.WORKER_MEMORY_HEADROOM;
    const workersInMemory: number = Math.max(1, Math.floor(memoryBudgetMb / workerMemoryMb));
    return Math.min(this.MAX_WORKER_COUNT, workersInMemory, taskCount);
  }

  private startWorker(batch: BacktestPoolBatch): Worker {
    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: {
        tickers: this.encodedTickers,
        strategyModulePath: this.strategyModulePath,
        commission: this.commission,
        autoParamsIncludeTradingCosts: this.autoParamsIncludeTradingCosts,
        tickPatterns: this.tickPatterns,
      },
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
    } else if (message.metrics || message.encodedBars) {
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
