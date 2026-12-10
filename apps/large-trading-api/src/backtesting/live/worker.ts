import { Bar, LiveLatestPrice } from '@shared';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import Backtester from '../backtester/backtester';
import LiveWorkerLifecycle from './worker-lifecycle';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const port: MessagePort = parentPort;
const { bars, strategyConfig, strategyModulePath, commission, barsPort } = workerData;

const strategyInstance = new (require(strategyModulePath).default)();
strategyInstance.silent = true;
const backtesterInstance = new Backtester();
const lifecycle = new LiveWorkerLifecycle({ strategyInstance, backtesterInstance, strategyConfig, commission });

function publishChangedBars(): void {
  port.postMessage(lifecycle.getChangedBars());
}

function requestBarsSince(startTime: number): Promise<Bar[] | null> {
  return new Promise<Bar[] | null>((resolve) => {
    barsPort.once('message', resolve);
    barsPort.postMessage(startTime);
  });
}

async function processPrice(latestPrice: LiveLatestPrice): Promise<void> {
  lifecycle.finalizeBar();
  const missingBars: Bar[] | null = lifecycle.hasMissingBarsBefore(latestPrice.time)
    ? await requestBarsSince(lifecycle.getNextOpenTime())
    : [];

  if (missingBars) {
    await lifecycle.addCompletedBars(missingBars);
    await lifecycle.processTick(latestPrice);
  }

  publishChangedBars();
}

async function run(): Promise<void> {
  await lifecycle.addCompletedBars(bars);
  publishChangedBars();
  port.on('message', processPrice);
}

run();
