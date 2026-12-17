import { Bar } from '@shared';
import { LiveLatestPrice } from '@interfaces';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import Backtester from '../backtester/backtester';
import LiveWorkerLifecycle from './worker-lifecycle';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const port: MessagePort = parentPort;
const { bars, strategyConfig, strategyModulePath, commission, barsPort, fundingPort } = workerData;

const strategyInstance = new (require(strategyModulePath).default)();
strategyInstance.silent = true;
const backtesterInstance = new Backtester();
const lifecycle = new LiveWorkerLifecycle({ strategyInstance, backtesterInstance, strategyConfig, commission });

function publishChangedBars(): void {
  port.postMessage(lifecycle.getChangedBars());
}

function requestFromMainThread<T>(requestPort: MessagePort, request: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    requestPort.once('message', resolve);
    requestPort.postMessage(request);
  });
}

async function processPriceAfterMissingBars(latestPrice: LiveLatestPrice): Promise<void> {
  const missingBars: Bar[] | null = lifecycle.hasMissingBarsBefore(latestPrice.time)
    ? await requestFromMainThread<Bar[]>(barsPort, lifecycle.getNextOpenTime())
    : [];

  if (missingBars) {
    await lifecycle.addCompletedBars(missingBars);
    await lifecycle.processTick(latestPrice);
  }
}

async function processPrice(latestPrice: LiveLatestPrice): Promise<void> {
  const completedBar: Bar | undefined = lifecycle.getCompletedBar();
  const fundingRate: number | null = completedBar ? await requestFromMainThread<number>(fundingPort, completedBar.times.open) : null;
  if (fundingRate !== null) lifecycle.finalizeBar(fundingRate);
  if (!completedBar || fundingRate !== null) await processPriceAfterMissingBars(latestPrice);
  publishChangedBars();
}

async function run(): Promise<void> {
  await lifecycle.addCompletedBars(bars);
  publishChangedBars();
  port.on('message', processPrice);
}

run();
