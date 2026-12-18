import { Bar, StrategyParamRanges, StrategyParams } from '@shared';
import { AutoParamsParamRange, AutoParamsWorkerResult, AutoParamsBenchmark, StrategyState } from '@interfaces';
import { ChildProcess, fork } from 'child_process';
import deepmerge from 'deepmerge';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Base from '../../base';
import clientDisconnect from '../../client-disconnect';
import Strategy from '../../strategy';
import { countBars } from '@utils';

export default class AutoParams extends Base {
  private readonly maxParallelWorkers = Math.max(1, os.cpus().length - 2); // reserve 2 cores for MongoDB/OS
  private readonly workerHeapHeadroom = 1.5;
  private readonly floatingPointTolerance = 1e-9;

  /** every combo walks all bars twice, once for the signals and once for the backtest, plus a final signal pass with the best params */
  public countSteps(tickers: Bar[][], autoParamsRanges: StrategyParamRanges): number {
    const combos: number = this.countCombinations(this.buildRanges(autoParamsRanges));
    return (combos * 2 + 1) * countBars(tickers);
  }

  public async handleStrategy(
    tickers: Bar[][],
    autoParamsRanges: StrategyParamRanges,
    strategy: Strategy,
    strategyModulePath: string,
    commission: number,
    onProgress: (steps: number) => void,
  ): Promise<Bar[][]> {
    const ranges: AutoParamsParamRange[] = this.buildRanges(autoParamsRanges);
    const benchmarks: AutoParamsBenchmark[] = await this.runWithWorkers(tickers, ranges, strategyModulePath, commission, onProgress);

    const bestBenchmark: AutoParamsBenchmark = benchmarks.reduce((best: AutoParamsBenchmark, benchmark: AutoParamsBenchmark) =>
      benchmark.score > best.score ? benchmark : best,
    );

    const bestTickers: Bar[][] = await this.runStrategy(tickers, bestBenchmark.params, strategy, onProgress);
    this.logTopBenchmarks(benchmarks);
    return bestTickers;
  }

  private logTopBenchmarks(benchmarks: AutoParamsBenchmark[]): void {
    const topBenchmarks: AutoParamsBenchmark[] = [...benchmarks]
      .sort((left: AutoParamsBenchmark, right: AutoParamsBenchmark) => left.score - right.score)
      .slice(-10);

    this.log();

    topBenchmarks.forEach((benchmark: AutoParamsBenchmark) => {
      const paramsText: string = Object.entries(benchmark.params)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
      this.log(paramsText, 'score:', Number(benchmark.score.toPrecision(3)));
    });

    this.log();
  }

  private async runWithWorkers(
    tickers: Bar[][],
    ranges: AutoParamsParamRange[],
    strategyModulePath: string,
    commission: number,
    onProgress: (steps: number) => void,
  ): Promise<AutoParamsBenchmark[]> {
    const tickersDir: string = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'auto-params-'));
    const tickersPath: string = path.join(tickersDir, 'tickers.json');

    try {
      await fs.promises.writeFile(tickersPath, JSON.stringify(tickers));
      return await this.evaluateAllCombos(ranges, [tickersPath, strategyModulePath, String(commission)], onProgress);
    } finally {
      await fs.promises.rm(tickersDir, { recursive: true, force: true });
    }
  }

  private async evaluateAllCombos(
    ranges: AutoParamsParamRange[],
    workerArgs: string[],
    onProgress: (steps: number) => void,
  ): Promise<AutoParamsBenchmark[]> {
    const combinations = this.generateCombinations(ranges);
    const firstCombo = combinations.next();
    if (firstCombo.done) return [];

    const workerMemoryBudget: number = os.freemem() * 0.85;
    const probeWorker: ChildProcess = this.startWorker(workerArgs, process.execArgv);
    let probe: AutoParamsWorkerResult;

    try {
      // Probe a single worker to measure its real memory — every worker loads the same bars.
      probe = await this.evaluateCombo(probeWorker, firstCombo.value, onProgress);
    } finally {
      probeWorker.kill();
    }

    const remainingCombos: number = this.countCombinations(ranges) - 1;
    if (remainingCombos === 0) return [probe.result];

    // V8 lets a heap grow up to its limit before it collects garbage, so each worker gets a limit and the budget is split by it.
    // Derive concurrency from free memory before any worker ran — reserve 2 cores for MongoDB/OS.
    const workersInMemory: number = Math.floor(workerMemoryBudget / (probe.peakMemory * this.workerHeapHeadroom));
    const workerCount: number = Math.min(this.maxParallelWorkers, Math.max(1, workersInMemory), remainingCombos);
    const heapLimitMb: number = Math.floor(workerMemoryBudget / workerCount / 2 ** 20);
    const heapLimitFlags: string[] = this.getHeapLimitFlags(heapLimitMb);
    const workers: ChildProcess[] = Array.from({ length: workerCount }, () => this.startWorker(workerArgs, heapLimitFlags));

    try {
      const workerBenchmarks: AutoParamsBenchmark[][] = await Promise.all(
        workers.map((worker: ChildProcess) => this.evaluateRemainingCombos(worker, combinations, onProgress)),
      );

      return [probe.result, ...workerBenchmarks.flat()];
    } finally {
      workers.forEach((worker: ChildProcess) => worker.kill());
    }
  }

  private getHeapLimitFlags(heapLimitMb: number): string[] {
    const flagsWithoutOldSpaceLimit: string[] = process.execArgv.filter((flag: string) => !flag.startsWith('--max-old-space-size'));
    return [...flagsWithoutOldSpaceLimit, `--max-heap-size=${heapLimitMb}`];
  }

  private startWorker(workerArgs: string[], execArgv: string[]): ChildProcess {
    return fork(path.join(__dirname, 'worker.js'), workerArgs, { execArgv, serialization: 'advanced' });
  }

  private async evaluateRemainingCombos(
    worker: ChildProcess,
    combinations: Generator<StrategyParams>,
    onProgress: (steps: number) => void,
  ): Promise<AutoParamsBenchmark[]> {
    const benchmarks: AutoParamsBenchmark[] = [];

    for (let combo = combinations.next(); !combo.done; combo = combinations.next()) {
      const workerResult: AutoParamsWorkerResult = await this.evaluateCombo(worker, combo.value, onProgress);
      benchmarks.push(workerResult.result);
    }

    return benchmarks;
  }

  private evaluateCombo(worker: ChildProcess, combo: StrategyParams, onProgress: (steps: number) => void): Promise<AutoParamsWorkerResult> {
    const clientDisconnected: AbortSignal = clientDisconnect.signal;

    return new Promise((resolve, reject) => {
      clientDisconnected.throwIfAborted();

      const removeListeners = () => {
        worker.off('message', onMessage);
        worker.off('error', onError);
        worker.off('exit', onExit);
        clientDisconnected.removeEventListener('abort', onAbort);
      };

      const onMessage = (message: any) => {
        if (message.steps) onProgress(message.steps);

        if ('error' in message) {
          removeListeners();
          reject(message.error);
        }

        if (message.result) {
          removeListeners();
          resolve(message);
        }
      };

      const onError = (error: Error) => {
        removeListeners();
        reject(error);
      };

      const onExit = (code: number | null) => {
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
      worker.send(combo);
    });
  }

  private countCombinations(ranges: AutoParamsParamRange[]): number {
    return ranges.reduce((count: number, range: AutoParamsParamRange) => count * range.values.length, 1);
  }

  private buildRanges(paramRanges: StrategyParamRanges): AutoParamsParamRange[] {
    return Object.entries(paramRanges).map(([key, { min, max, step }]) => {
      const stepCount: number = Math.floor((max - min) / step + this.floatingPointTolerance);
      const values: number[] = Array.from({ length: stepCount + 1 }, (_, i: number) => Math.round((min + i * step) * 1e10) / 1e10);
      return { key, values };
    });
  }

  private *generateCombinations(ranges: AutoParamsParamRange[]): Generator<StrategyParams> {
    if (ranges.length === 0) {
      yield {};
      return;
    }

    const indices = new Array(ranges.length).fill(0);

    while (true) {
      const combo: StrategyParams = {};
      for (let i = 0; i < ranges.length; i++) combo[ranges[i].key] = ranges[i].values[indices[i]];
      yield combo;

      let carry = 1;

      for (let i = ranges.length - 1; i >= 0 && carry; i--) {
        indices[i]++;

        if (indices[i] >= ranges[i].values.length) {
          indices[i] = 0;
        } else {
          carry = 0;
        }
      }

      if (carry) break;
    }
  }

  private async runStrategy(
    tickers: Bar[][],
    params: StrategyParams,
    strategy: Strategy,
    onProgress: (steps: number) => void,
  ): Promise<Bar[][]> {
    const clonedTickers: Bar[][] = deepmerge([], tickers);
    const result: Bar[][] = [];

    for (const currentTicker of clonedTickers) {
      currentTicker.forEach((bar: Bar) => {
        bar.backtest = { signals: [] };
      });

      const signalState: StrategyState = {};
      const signalWindow: Bar[] = []; // grown by push, a slice per bar would copy the whole prefix and make the run quadratic

      for (let i = 0; i < currentTicker.length; i++) {
        await clientDisconnect.throwIfDisconnected();
        signalWindow.push(currentTicker[i]);
        await strategy.stepSetSignals(signalWindow, signalState, params);
        onProgress(1);
      }

      result.push(currentTicker);
    }

    return result;
  }
}
