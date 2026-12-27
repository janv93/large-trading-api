import { Bars, decodeBars } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';
import { MessagePort, parentPort, workerData } from 'worker_threads';
import Backtester from '../backtester/backtester';
import LiveWorkerLifecycle from './worker-lifecycle';

if (!parentPort) {
  throw new Error('This file must run as a worker thread.');
}

const priceTickPort: MessagePort = parentPort;
const { encodedBars, strategyParams, strategyModulePath, commission, barsPort, fundingPort } = workerData;

const strategyInstance = new (require(strategyModulePath).default)();
strategyInstance.silent = true;
const backtesterInstance = new Backtester();
const completedBars: Bars = decodeBars(encodedBars);
const lifecycle = new LiveWorkerLifecycle(
  new Bars(completedBars, completedBars.timeframe),
  strategyInstance,
  backtesterInstance,
  strategyParams,
  commission,
);

function publishChangedBars(): void {
  priceTickPort.postMessage(lifecycle.getEncodedChangedBars());
}

function requestFromMainThread<T>(requestPort: MessagePort, request: unknown): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    requestPort.once('message', resolve);
    requestPort.postMessage(request);
  });
}

async function processPriceTickAfterMissingBars(priceTick: LivePriceTick): Promise<void> {
  if (lifecycle.hasMissingBarsBefore(priceTick.time)) {
    const encodedMissingBars: Uint8Array | null = await requestFromMainThread<Uint8Array>(barsPort, lifecycle.getNextOpenTime());
    if (!encodedMissingBars) return;
    await lifecycle.addCompletedBars(decodeBars(encodedMissingBars));
  }

  await lifecycle.processPriceTick(priceTick);
}

async function handlePriceTick(priceTick: LivePriceTick): Promise<void> {
  const fundingTimeRange: LiveFundingTimeRange | undefined = lifecycle.getCompletedBarFundingTimeRange();
  const fundingRate: number | null = fundingTimeRange ? await requestFromMainThread<number>(fundingPort, fundingTimeRange) : null;
  if (fundingRate !== null) lifecycle.finalizeBar(fundingRate);
  if (!fundingTimeRange || fundingRate !== null) await processPriceTickAfterMissingBars(priceTick);
  publishChangedBars();
}

async function run(): Promise<void> {
  await lifecycle.addCompletedBars(completedBars);
  publishChangedBars();
  priceTickPort.on('message', handlePriceTick);
}

run();
