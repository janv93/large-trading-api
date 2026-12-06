import { Bar, LiveLatestPrice } from '@shared';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import Backtester from '../backtester/backtester';
import LiveWorkerLifecycle from './worker-lifecycle';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const port: MessagePort = parentPort;
const { bars, strategyConfig, strategyModulePath, timeframeMs, commission, barsPort } = workerData;

const strategyInstance = new (require(strategyModulePath).default)();
strategyInstance.silent = true;
const backtesterInstance = new Backtester();
const lifecycle = new LiveWorkerLifecycle({ strategyInstance, backtesterInstance, strategyConfig, timeframeMs, commission });

function publishChangedBars(): void {
  port.postMessage(lifecycle.takeChangedBars());
}

function requestBarsSince(startTime: number): Promise<Bar[]> {
  return new Promise<Bar[]>((resolve) => {
    barsPort.once('message', resolve);
    barsPort.postMessage(startTime);
  });
}

async function processPrice(latestPrice: LiveLatestPrice): Promise<void> {
  lifecycle.finalizeBar();

  if (lifecycle.hasMissingBarsBefore(latestPrice.time)) {
    await lifecycle.addCompletedBars(await requestBarsSince(lifecycle.getNextOpenTime()));
  }

  await lifecycle.processTick(latestPrice);
  publishChangedBars();
}

async function run(): Promise<void> {
  await lifecycle.addCompletedBars(bars);
  publishChangedBars();
  port.on('message', processPrice);
}

run();
