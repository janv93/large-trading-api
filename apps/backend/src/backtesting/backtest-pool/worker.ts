import { Bars, decodeBars, encodeBars } from '@shared';
import { BacktestPoolResultType, BacktestPoolTask, BacktestPoolWorkerData } from '@interfaces';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import AutoParams from '../auto-params/auto-params';
import Backtester from '../backtester/backtester';
import Strategy from '../../strategy';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const PROGRESS_BATCH_STEPS = 1000;
const mainThreadPort: MessagePort = parentPort;
const { tickers, strategyModulePath, commission, autoParamsIncludeTradingCosts }: BacktestPoolWorkerData = workerData;
const strategyClass = require(strategyModulePath).default;

mainThreadPort.on('message', handleTask);

async function handleTask(task: BacktestPoolTask): Promise<void> {
  try {
    await runTask(task);
  } catch (err) {
    mainThreadPort.postMessage({ error: err });
  }
}

async function runTask(task: BacktestPoolTask): Promise<void> {
  let steps = 0;

  const reportProgress = (): void => {
    // batched so a long run does not flood the main thread
    if (++steps % PROGRESS_BATCH_STEPS === 0) mainThreadPort.postMessage({ steps: PROGRESS_BATCH_STEPS });
  };

  const bars: Bars = decodeBars(tickers[task.tickerIndex]);
  const strategy: Strategy = new strategyClass();
  const backtester = new Backtester();
  strategy.silent = true;
  backtester.silent = true;
  await strategy.setSignalsForAllBars(bars, task.params, reportProgress);
  backtester.calcBacktestPerformanceForAllBars(bars, commission, reportProgress);
  const unreportedSteps: number = steps % PROGRESS_BATCH_STEPS;

  switch (task.resultType) {
    case BacktestPoolResultType.Metrics:
      mainThreadPort.postMessage({ steps: unreportedSteps, metrics: AutoParams.calcTickerMetrics(bars, autoParamsIncludeTradingCosts) });
      break;
    case BacktestPoolResultType.Bars: {
      const encodedBars: Uint8Array = encodeBars(bars);
      mainThreadPort.postMessage({ steps: unreportedSteps, encodedBars }, [encodedBars.buffer as ArrayBuffer]);
      break;
    }
  }
}
