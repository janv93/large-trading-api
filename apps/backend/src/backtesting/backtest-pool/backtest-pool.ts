import { Bar, StrategyParams } from '@shared';
import {
  AutoParamsTickerMetrics,
  BacktestPoolTask,
  BacktestPoolTaskResult,
  BacktestPoolTicker,
  BacktestPoolWorkerMessage,
  BacktestPoolWorkerSizing,
} from '@interfaces';
import * as os from 'os';
import * as path from 'path';
import { Worker } from 'worker_threads';
import Base from '../../base';
import clientDisconnect from '../../client-disconnect';
import { countSharedTickerBars, createSharedTicker } from './shared-ticker';

export default class BacktestPool extends Base {
  private readonly MAX_WORKER_COUNT = Math.max(1, os.cpus().length - 2); // reserve 2 cores for MongoDB/OS
  private readonly FREE_MEMORY_SHARE = 0.85;
  private readonly PEAK_HEAP_BYTES_PER_BAR = 1330; // measured with the most memory-hungry strategy on 100k bars
  private readonly WORKER_HEAP_HEADROOM = 1.5;
  private readonly tickers: BacktestPoolTicker[];

  constructor(
    tickers: Bar[][],
    private readonly strategyModulePath: string,
    private readonly commission: number,
    private readonly onProgress: (steps: number) => void,
  ) {
    super();
    this.tickers = tickers.map((bars: Bar[]) => createSharedTicker(bars));
  }

  /** the metrics of every ticker for every params, in the order of the params and the tickers */
  public async calcTickerMetrics(paramsList: StrategyParams[]): Promise<AutoParamsTickerMetrics[][]> {
    const tasks: BacktestPoolTask[] = paramsList.flatMap((params: StrategyParams) => this.createTasks(params, false));
    const tickerMetrics: AutoParamsTickerMetrics[] = [];
    const tickerCount: number = this.tickers.length;

    for await (const result of this.runTasks(tasks)) tickerMetrics.push(result.metrics!);

    return paramsList.map((_params: StrategyParams, i: number) => tickerMetrics.slice(i * tickerCount, (i + 1) * tickerCount));
  }

  /** every ticker's bars after its backtest as one JSON line, in the order of the tickers, each as soon as it and the ones before it are done */
  public async *serializeBacktests(params: StrategyParams): AsyncGenerator<Uint8Array> {
    for await (const result of this.runTasks(this.createTasks(params, true))) yield result.barsLine!;
  }

  private createTasks(params: StrategyParams, serializesBars: boolean): BacktestPoolTask[] {
    return this.tickers.map((_ticker: BacktestPoolTicker, tickerIndex: number) => ({ tickerIndex, params, serializesBars }));
  }

  private async *runTasks(tasks: BacktestPoolTask[]): AsyncGenerator<BacktestPoolTaskResult> {
    clientDisconnect.signal.throwIfAborted();
    const workers: Worker[] = [];
    const finishedResults = new Map<number, BacktestPoolTaskResult>();
    const taskFailure = new AbortController();
    let nextTaskIndex = 0;
    let signalTaskEnd: () => void = () => undefined;

    const runNextTasks = async (worker: Worker): Promise<void> => {
      try {
        while (nextTaskIndex < tasks.length) {
          const taskIndex: number = nextTaskIndex++;
          finishedResults.set(taskIndex, await this.runTask(worker, tasks[taskIndex]));
          signalTaskEnd();
        }
      } catch (err) {
        nextTaskIndex = tasks.length;
        taskFailure.abort(err);
        signalTaskEnd();
      }
    };

    try {
      const { workerCount, heapLimitMb }: BacktestPoolWorkerSizing = this.calcWorkerCountAndHeapLimit(tasks.length);
      for (let i = 0; i < workerCount; i++) workers.push(this.startWorker(heapLimitMb));
      workers.forEach((worker: Worker) => runNextTasks(worker));

      for (let taskIndex = 0; taskIndex < tasks.length; taskIndex++) {
        while (!finishedResults.has(taskIndex)) {
          taskFailure.signal.throwIfAborted();
          await new Promise<void>((resolve) => (signalTaskEnd = resolve));
        }

        const result: BacktestPoolTaskResult = finishedResults.get(taskIndex)!;
        finishedResults.delete(taskIndex);
        yield result;
      }
    } finally {
      nextTaskIndex = tasks.length;
      await Promise.all(workers.map((worker: Worker) => worker.terminate()));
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

  private startWorker(heapLimitMb: number): Worker {
    return new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { tickers: this.tickers, strategyModulePath: this.strategyModulePath, commission: this.commission },
      resourceLimits: { maxOldGenerationSizeMb: heapLimitMb },
    });
  }

  private runTask(worker: Worker, task: BacktestPoolTask): Promise<BacktestPoolTaskResult> {
    const clientDisconnected: AbortSignal = clientDisconnect.signal;

    return new Promise((resolve, reject) => {
      clientDisconnected.throwIfAborted();

      const removeListeners = () => {
        worker.off('message', onMessage);
        worker.off('error', onError);
        worker.off('exit', onExit);
        clientDisconnected.removeEventListener('abort', onAbort);
      };

      const onMessage = (message: BacktestPoolWorkerMessage) => {
        if (message.steps) this.onProgress(message.steps);

        if ('error' in message) {
          removeListeners();
          reject(message.error);
        }

        if (message.metrics || message.barsLine) {
          removeListeners();
          resolve(message);
        }
      };

      const onError = (error: Error) => {
        removeListeners();
        reject(error);
      };

      const onExit = (code: number) => {
        removeListeners();
        reject(new Error(`Worker exited with code ${code}`));
      };

      const onAbort = () => {
        removeListeners();
        reject(clientDisconnected.reason);
      };

      worker.on('message', onMessage);
      worker.on('error', onError);
      worker.on('exit', onExit);
      clientDisconnected.addEventListener('abort', onAbort);
      worker.postMessage(task);
    });
  }
}
