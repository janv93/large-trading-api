import { Bar } from '@shared';
import { BacktestPoolTask, BacktestPoolWorkerData } from '@interfaces';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import Backtester from '../backtester/backtester';
import Strategy from '../../strategy';
import { createBars } from './shared-ticker';
import { calcTickerMetrics } from '@utils';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const PROGRESS_BATCH_STEPS = 1000;
const mainThreadPort: MessagePort = parentPort;
const { tickers, strategyModulePath, commission }: BacktestPoolWorkerData = workerData;
const strategyClass = require(strategyModulePath).default;

mainThreadPort.on('message', async (task: BacktestPoolTask) => {
  try {
    await runTask(task);
  } catch (err) {
    mainThreadPort.postMessage({ error: err });
  }
});

async function runTask(task: BacktestPoolTask): Promise<void> {
  let steps = 0;

  const reportProgress = (): void => {
    // batched so a long run does not flood the main thread
    if (++steps % PROGRESS_BATCH_STEPS === 0) mainThreadPort.postMessage({ steps: PROGRESS_BATCH_STEPS });
  };

  const bars: Bar[] = createBars(tickers[task.tickerIndex]);
  const strategy: Strategy = new strategyClass();
  const backtester = new Backtester();
  strategy.silent = true;
  backtester.silent = true;
  await strategy.setSignalsForAllBars(bars, task.params, reportProgress);
  await backtester.calcBacktestPerformanceForAllBars(bars, commission, reportProgress);
  const unreportedSteps: number = steps % PROGRESS_BATCH_STEPS;

  if (task.serializesBars) {
    const barsLine: Uint8Array = new TextEncoder().encode(JSON.stringify(bars) + '\n');
    mainThreadPort.postMessage({ steps: unreportedSteps, barsLine }, [barsLine.buffer as ArrayBuffer]);
  } else {
    mainThreadPort.postMessage({ steps: unreportedSteps, metrics: calcTickerMetrics(bars) });
  }
}
