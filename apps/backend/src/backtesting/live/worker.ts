import { Bar } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import Backtester from '../backtester/backtester';
import LiveWorkerLifecycle from './worker-lifecycle';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const priceTickPort: MessagePort = parentPort;
const { bars, strategyParams, strategyModulePath, commission, barsPort, fundingPort } = workerData;

const strategyInstance = new (require(strategyModulePath).default)();
strategyInstance.silent = true;
const backtesterInstance = new Backtester();
const lifecycle = new LiveWorkerLifecycle({ strategyInstance, backtesterInstance, strategyParams, commission });

function publishChangedBars(): void {
  priceTickPort.postMessage(lifecycle.getChangedBars());
}

function requestFromMainThread<T>(requestPort: MessagePort, request: unknown): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    requestPort.once('message', resolve);
    requestPort.postMessage(request);
  });
}

async function processPriceTickAfterMissingBars(priceTick: LivePriceTick): Promise<void> {
  const missingBars: Bar[] | null = lifecycle.hasMissingBarsBefore(priceTick.time)
    ? await requestFromMainThread<Bar[]>(barsPort, lifecycle.getNextOpenTime())
    : [];

  if (missingBars) {
    await lifecycle.addCompletedBars(missingBars);
    await lifecycle.processPriceTick(priceTick);
  }
}

async function handlePriceTick(priceTick: LivePriceTick): Promise<void> {
  const fundingTimeRange: LiveFundingTimeRange | undefined = lifecycle.getCompletedBarFundingTimeRange();
  const fundingRate: number | null = fundingTimeRange ? await requestFromMainThread<number>(fundingPort, fundingTimeRange) : null;
  if (fundingRate !== null) lifecycle.finalizeBar(fundingRate);
  if (!fundingTimeRange || fundingRate !== null) await processPriceTickAfterMissingBars(priceTick);
  publishChangedBars();
}

async function run(): Promise<void> {
  await lifecycle.addCompletedBars(bars);
  publishChangedBars();
  priceTickPort.on('message', handlePriceTick);
}

run();
