import { Bar, Exchange, StrategyParams } from '@shared';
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
import { sleep } from '@utils';

export default class Live extends Base {
  private readonly POLLING_INTERVAL_MS = 1000;
  private readonly pendingRequests = new Set<Promise<Bar[] | number>>();

  constructor(private readonly activeRun: Run) {
    super();
  }

  public async run(
    tickers: Bar[][],
    strategyModulePath: string,
    strategyParams: StrategyParams,
    commission: number,
    output: Writable,
  ): Promise<void> {
    if (!tickers.length || this.activeRun.signal.aborted) return;
    const workers: Worker[] = [];
    const busyWorkers = new Set<Worker>();
    const workersByPriceSource = new Map<string, Map<Bar, Worker>>();
    let workerError: Error | undefined;
    let results;

    try {
      for (const bars of tickers) {
        const worker: Worker = this.spawnWorker(bars, strategyModulePath, strategyParams, commission);
        const priceSource: string = `${bars[0].exchange}:${bars[0].feed}`;
        workers.push(worker);
        busyWorkers.add(worker);

        worker.once('error', (err: Error) => {
          workerError = err;
          this.activeRun.stop();
        });

        worker.on('message', (changedBars: Bar[]) => {
          busyWorkers.delete(worker);
          if (changedBars.length && !this.activeRun.signal.aborted && !output.writableEnded)
            output.write(JSON.stringify(changedBars) + '\n');
        });

        if (!workersByPriceSource.has(priceSource)) workersByPriceSource.set(priceSource, new Map());
        workersByPriceSource.get(priceSource)!.set(bars[0], worker);
      }

      for (const workersByBar of workersByPriceSource.values()) {
        this.publishPriceTicksUntilStopped(workersByBar, busyWorkers);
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

  private spawnWorker(bars: Bar[], strategyModulePath: string, strategyParams: StrategyParams, commission: number): Worker {
    const { port1: barsPort, port2: workerBarsPort } = new MessageChannel();
    const { port1: fundingPort, port2: workerFundingPort } = new MessageChannel();

    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { bars, strategyParams, strategyModulePath, commission, barsPort: workerBarsPort, fundingPort: workerFundingPort },
      transferList: [workerBarsPort, workerFundingPort],
    });

    barsPort.on('message', (startTime: number) => this.handleWorkerRequest(barsPort, bars[0], startTime));
    fundingPort.on('message', (timeRange: LiveFundingTimeRange) => this.handleWorkerRequest(fundingPort, bars[0], timeRange));

    return worker;
  }

  private async handleWorkerRequest(port: MessagePort, bar: Bar, request: number | LiveFundingTimeRange): Promise<void> {
    if (this.activeRun.signal.aborted) return;
    const REQUEST_TIMEOUT_MS = 30_000;
    const abortController = new AbortController();
    const requestSignal: AbortSignal = AbortSignal.any([this.activeRun.signal, abortController.signal]);
    const needsBars = typeof request === 'number';
    const description: string = needsBars ? `Missing ${bar.symbol} bars` : `${bar.symbol} funding`;

    const timeout = setTimeout(() => {
      abortController.abort();
      this.reportRequestFailure(port, description, `timed out after ${REQUEST_TIMEOUT_MS} ms`);
    }, REQUEST_TIMEOUT_MS);

    let download: Promise<Bar[] | number> | undefined;

    try {
      download = needsBars
        ? executionContext.run(requestSignal, getBarsSince, bar, request)
        : executionContext.run(requestSignal, getFundingRate, bar, request);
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

  private async publishPriceTicksUntilStopped(workersByBar: Map<Bar, Worker>, busyWorkers: Set<Worker>): Promise<void> {
    while (!this.activeRun.signal.aborted) {
      await this.publishPriceTicks(workersByBar, busyWorkers);
      await sleep(this.POLLING_INTERVAL_MS);
    }
  }

  private async publishPriceTicks(workersByBar: Map<Bar, Worker>, busyWorkers: Set<Worker>): Promise<void> {
    const bars: Bar[] = [...workersByBar.keys()];

    try {
      if (bars[0].exchange === Exchange.Alpaca && !alpaca.isInSession(bars[0].feed!)) return;
      const priceTicks: Map<string, LivePriceTick> = await getPriceTicks(bars, this.POLLING_INTERVAL_MS);
      if (this.activeRun.signal.aborted) return;

      for (const [bar, worker] of workersByBar) {
        const priceTick: LivePriceTick | undefined = priceTicks.get(bar.symbol);

        if (priceTick && !busyWorkers.has(worker)) {
          busyWorkers.add(worker);
          worker.postMessage(priceTick);
        }
      }
    } catch (err: any) {
      this.logErr(`Live price ticks from ${bars[0].exchange} failed: ${this.getErrorMessage(err)}`);
    }
  }
}

function getPriceTicks(bars: Bar[], timeoutMs: number): Promise<Map<string, LivePriceTick>> {
  switch (bars[0].exchange) {
    case Exchange.Binance:
      return binance.fetchPriceTicks(timeoutMs);
    case Exchange.Kucoin:
      return kucoin.fetchPriceTicks(timeoutMs);
    case Exchange.Alpaca:
      return alpaca.fetchPriceTicks(
        bars.map((bar: Bar) => bar.symbol),
        bars[0].feed!,
        timeoutMs,
      );
  }
}

function getFundingRate(bar: Bar, { startTime, endTime }: LiveFundingTimeRange): Promise<number> {
  switch (bar.exchange) {
    case Exchange.Binance:
      return binance.getFundingRate(bar.symbol, startTime, endTime);
    case Exchange.Kucoin:
      return kucoin.getFundingRate(bar.symbol, startTime, endTime);
    case Exchange.Alpaca:
      return alpaca.getFundingRate();
  }
}

function getBarsSince(bar: Bar, startTime: number): Promise<Bar[]> {
  switch (bar.exchange) {
    case Exchange.Binance:
      return binance.getBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe);
    case Exchange.Kucoin:
      return kucoin.getBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe);
    case Exchange.Alpaca:
      return alpaca.fetchBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe, bar.feed!);
  }
}
