import { Bars, Exchange, FrameType, StrategyParams, encodeBars } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';
import { once } from 'events';
import * as path from 'path';
import { Writable } from 'stream';
import { MessageChannel, MessagePort, Worker } from 'worker_threads';
import Base from '../../base';
import executionContext from '../../execution-context';
import alpaca from '../../exchanges/alpaca';
import binance from '../../exchanges/binance';
import kucoin from '../../exchanges/kucoin';
import Run from '../run';
import { sleep, writeFrame } from '@utils';

export default class Live extends Base {
  private readonly POLLING_INTERVAL_MS = 1000;
  private readonly pendingRequests = new Set<Promise<Uint8Array | number>>();

  constructor(private readonly activeRun: Run) {
    super();
  }

  public async run(
    tickers: Bars[],
    strategyModulePath: string,
    strategyParams: StrategyParams,
    commission: number,
    output: Writable,
  ): Promise<void> {
    if (!tickers.length || this.activeRun.signal.aborted) return;
    const workers: Worker[] = [];
    const busyWorkers = new Set<Worker>();
    const workersByPriceSource = new Map<string, Map<Bars, Worker>>();
    let workerError: Error | undefined;
    let results;

    try {
      for (const bars of tickers) {
        const worker: Worker = this.spawnWorker(bars, strategyModulePath, strategyParams, commission);
        const priceSource: string = `${bars.exchange}:${bars.feed}`;
        workers.push(worker);
        busyWorkers.add(worker);

        worker.once('error', (err: Error) => {
          workerError = err;
          this.activeRun.stop();
        });

        worker.on('message', (encodedChangedBars: Uint8Array | undefined) => {
          busyWorkers.delete(worker);
          if (encodedChangedBars && !this.activeRun.signal.aborted && !output.writableEnded)
            writeFrame(output, FrameType.Bars, encodedChangedBars);
        });

        if (!workersByPriceSource.has(priceSource)) workersByPriceSource.set(priceSource, new Map());
        workersByPriceSource.get(priceSource)!.set(bars, worker);
      }

      for (const workersByTicker of workersByPriceSource.values()) {
        this.publishPriceTicksUntilStopped(workersByTicker, busyWorkers);
      }

      await once(this.activeRun.signal, 'abort');
    } finally {
      const terminations = workers.map((worker) => worker.terminate());
      results = await Promise.allSettled([...this.pendingRequests, ...terminations]);
    }

    if (workerError) throw workerError;

    for (const result of results) {
      if (result.status === 'rejected' && !executionContext.isCancellation(result.reason)) throw result.reason;
    }
  }

  private spawnWorker(bars: Bars, strategyModulePath: string, strategyParams: StrategyParams, commission: number): Worker {
    const { port1: barsPort, port2: workerBarsPort } = new MessageChannel();
    const { port1: fundingPort, port2: workerFundingPort } = new MessageChannel();
    const encodedBars: Uint8Array = encodeBars(bars);

    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: {
        encodedBars,
        strategyParams,
        strategyModulePath,
        commission,
        barsPort: workerBarsPort,
        fundingPort: workerFundingPort,
      },
      transferList: [encodedBars.buffer as ArrayBuffer, workerBarsPort, workerFundingPort],
    });

    barsPort.on('message', (startTime: number) => this.handleWorkerRequest(barsPort, bars, startTime));
    fundingPort.on('message', (timeRange: LiveFundingTimeRange) => this.handleWorkerRequest(fundingPort, bars, timeRange));

    return worker;
  }

  private async handleWorkerRequest(port: MessagePort, bars: Bars, request: number | LiveFundingTimeRange): Promise<void> {
    if (this.activeRun.signal.aborted) return;
    const REQUEST_TIMEOUT_MS = 30_000;
    const abortController = new AbortController();
    const requestSignal: AbortSignal = AbortSignal.any([this.activeRun.signal, abortController.signal]);
    const needsBars = typeof request === 'number';
    const description: string = needsBars ? `Missing ${bars.symbol} bars` : `${bars.symbol} funding`;

    const timeout = setTimeout(() => {
      abortController.abort();
      this.reportRequestFailure(port, description, `timed out after ${REQUEST_TIMEOUT_MS} ms`);
    }, REQUEST_TIMEOUT_MS);

    let download: Promise<Uint8Array | number> | undefined;

    try {
      download = needsBars
        ? executionContext.run(requestSignal, getEncodedBarsSince, bars, request)
        : executionContext.run(requestSignal, getFundingRate, bars, request);
      this.pendingRequests.add(download);
      const result = await download;
      if (!requestSignal.aborted) port.postMessage(result);
    } catch (err) {
      if (!requestSignal.aborted) this.reportRequestFailure(port, description, this.getErrorMessage(err));
    } finally {
      clearTimeout(timeout);
      if (download) this.pendingRequests.delete(download);
    }
  }

  private reportRequestFailure(port: MessagePort, description: string, message: string): void {
    if (this.activeRun.signal.aborted) return;
    this.logErr(`${description} failed: ${message}`);
    port.postMessage(null);
  }

  private async publishPriceTicksUntilStopped(workersByTicker: Map<Bars, Worker>, busyWorkers: Set<Worker>): Promise<void> {
    while (!this.activeRun.signal.aborted) {
      await this.publishPriceTicks(workersByTicker, busyWorkers);
      await sleep(this.POLLING_INTERVAL_MS);
    }
  }

  private async publishPriceTicks(workersByTicker: Map<Bars, Worker>, busyWorkers: Set<Worker>): Promise<void> {
    const tickers: Bars[] = [...workersByTicker.keys()];
    const { exchange, feed } = tickers[0];

    try {
      if (exchange === Exchange.Alpaca && !alpaca.isInSession(feed!)) return;
      const priceTicks: Map<string, LivePriceTick> = await getPriceTicks(tickers, this.POLLING_INTERVAL_MS);
      if (this.activeRun.signal.aborted) return;

      for (const [bars, worker] of workersByTicker) {
        const priceTick: LivePriceTick | undefined = priceTicks.get(bars.symbol);

        if (priceTick && !busyWorkers.has(worker)) {
          busyWorkers.add(worker);
          worker.postMessage(priceTick);
        }
      }
    } catch (err: any) {
      this.logErr(`Live price ticks from ${exchange} failed: ${this.getErrorMessage(err)}`);
    }
  }
}

function getPriceTicks(tickers: Bars[], timeoutMs: number): Promise<Map<string, LivePriceTick>> {
  switch (tickers[0].exchange) {
    case Exchange.Binance:
      return binance.fetchPriceTicks(timeoutMs);
    case Exchange.Kucoin:
      return kucoin.fetchPriceTicks(timeoutMs);
    case Exchange.Alpaca:
      return alpaca.fetchPriceTicks(
        tickers.map((bars: Bars) => bars.symbol),
        tickers[0].feed!,
        timeoutMs,
      );
  }
}

function getFundingRate(bars: Bars, { startTime, endTime }: LiveFundingTimeRange): Promise<number> {
  switch (bars.exchange) {
    case Exchange.Binance:
      return binance.getFundingRate(bars.symbol, startTime, endTime);
    case Exchange.Kucoin:
      return kucoin.getFundingRate(bars.symbol, startTime, endTime);
    case Exchange.Alpaca:
      return alpaca.getFundingRate();
  }
}

async function getEncodedBarsSince(bars: Bars, startTime: number): Promise<Uint8Array> {
  return encodeBars(await getBarsSince(bars, startTime));
}

function getBarsSince(bars: Bars, startTime: number): Promise<Bars> {
  switch (bars.exchange) {
    case Exchange.Binance:
      return binance.getBarsFromStartUntilNow(bars.symbol, startTime, bars.timeframe);
    case Exchange.Kucoin:
      return kucoin.getBarsFromStartUntilNow(bars.symbol, startTime, bars.timeframe);
    case Exchange.Alpaca:
      return alpaca.fetchBarsFromStartUntilNow(bars.symbol, startTime, bars.timeframe, bars.feed!);
  }
}
