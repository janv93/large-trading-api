import { Bar, Exchange, StrategyParams } from '@shared';
import { LiveLatestPrice } from '@interfaces';
import { once } from 'events';
import * as path from 'path';
import { MessageChannel, MessagePort, Worker } from 'worker_threads';
import Base from '../../base';
import clientDisconnect from '../../client-disconnect';
import alpaca from '../../exchanges/alpaca';
import binance from '../../exchanges/binance';
import kucoin from '../../exchanges/kucoin';
import { sleep } from '@utils';

export default class Live extends Base {
  private readonly pollingIntervalMs = 1000;

  public async run(
    tickers: Bar[][],
    strategyModulePath: string,
    strategyParams: StrategyParams,
    commission: number,
    onBars: (bars: Bar[]) => void,
  ): Promise<void> {
    const clientDisconnected: AbortSignal = clientDisconnect.signal;
    if (!tickers.length || clientDisconnected.aborted) return;
    const abortController = new AbortController();
    const workers: Worker[] = [];
    const busyWorkers = new Set<Worker>();
    const workersByPriceSource = new Map<string, Map<Bar, Worker>>();

    try {
      for (const bars of tickers) {
        const worker: Worker = this.spawnWorker(bars, strategyModulePath, strategyParams, commission);
        const priceSource: string = `${bars[0].exchange}:${bars[0].feed}`;
        workers.push(worker);
        busyWorkers.add(worker);

        worker.on('message', (changedBars: Bar[]) => {
          busyWorkers.delete(worker);
          if (changedBars.length) onBars(changedBars);
        });

        if (!workersByPriceSource.has(priceSource)) workersByPriceSource.set(priceSource, new Map());
        workersByPriceSource.get(priceSource)!.set(bars[0], worker);
      }

      const workerFailed = new Promise<never>((_, reject) => {
        workers.forEach((worker) => worker.once('error', reject));
      });

      workersByPriceSource.forEach((workersByBar: Map<Bar, Worker>) =>
        this.publishPricesUntilStopped(workersByBar, busyWorkers, abortController.signal),
      );

      await Promise.race([once(clientDisconnected, 'abort'), workerFailed]);
    } finally {
      abortController.abort();
      await Promise.all(workers.map((worker) => worker.terminate()));
    }
  }

  private spawnWorker(bars: Bar[], strategyModulePath: string, strategyParams: StrategyParams, commission: number): Worker {
    const { port1: barsPort, port2: workerBarsPort } = new MessageChannel();
    const { port1: fundingPort, port2: workerFundingPort } = new MessageChannel();

    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { bars, strategyParams, strategyModulePath, commission, barsPort: workerBarsPort, fundingPort: workerFundingPort },
      transferList: [workerBarsPort, workerFundingPort],
    });

    this.answerRequests(barsPort, (startTime: number) => this.getBarsSince(bars[0], startTime), `Missing ${bars[0].symbol} bars`);
    this.answerRequests(fundingPort, (openTime: number) => this.getFundingRate(bars[0], openTime), `${bars[0].symbol} funding`);
    return worker;
  }

  private answerRequests(port: MessagePort, getAnswer: (request: number) => Promise<unknown>, description: string): void {
    port.on('message', async (request: number) => {
      const abortController = new AbortController();
      const requestSignal: AbortSignal = AbortSignal.any([clientDisconnect.signal, abortController.signal]);

      try {
        const answer: Promise<unknown> = clientDisconnect.run(requestSignal, () => getAnswer(request));
        port.postMessage(await this.getWithinTimeout(answer, 30_000));
      } catch (err: any) {
        abortController.abort();
        this.logErr(`${description} failed: ${this.getErrorMessage(err)}`);
        port.postMessage(null);
      }
    });
  }

  private async getWithinTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timeout!: ReturnType<typeof setTimeout>;

    const timedOut = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    });

    try {
      return await Promise.race([promise, timedOut]);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async publishPricesUntilStopped(workersByBar: Map<Bar, Worker>, busyWorkers: Set<Worker>, stopped: AbortSignal): Promise<void> {
    while (!stopped.aborted) {
      await this.publishLatestPrices(workersByBar, busyWorkers);
      await sleep(this.pollingIntervalMs);
    }
  }

  private async publishLatestPrices(workersByBar: Map<Bar, Worker>, busyWorkers: Set<Worker>): Promise<void> {
    const bars: Bar[] = [...workersByBar.keys()];

    try {
      if (!(await this.isTrading(bars[0]))) return;
      const latestPrices: Map<string, LiveLatestPrice> = await this.getLatestPrices(bars);

      workersByBar.forEach((worker: Worker, bar: Bar) => {
        const latestPrice: LiveLatestPrice | undefined = latestPrices.get(bar.symbol);

        if (latestPrice && !busyWorkers.has(worker)) {
          busyWorkers.add(worker);
          worker.postMessage(latestPrice);
        }
      });
    } catch (err: any) {
      this.logErr(`Live prices from ${bars[0].exchange} failed: ${this.getErrorMessage(err)}`);
    }
  }

  private async isTrading(bar: Bar): Promise<boolean> {
    return bar.exchange === Exchange.Alpaca ? alpaca.isInSession(bar.feed) : true;
  }

  private getLatestPrices(bars: Bar[]): Promise<Map<string, LiveLatestPrice>> {
    switch (bars[0].exchange) {
      case Exchange.Binance:
        return binance.fetchLatestPrices(this.pollingIntervalMs);
      case Exchange.Kucoin:
        return kucoin.fetchLatestPrices(this.pollingIntervalMs);
      case Exchange.Alpaca:
        return alpaca.fetchLatestPrices(
          bars.map((bar: Bar) => bar.symbol),
          bars[0].feed,
          this.pollingIntervalMs,
        );
    }
  }

  private getFundingRate(bar: Bar, openTime: number): Promise<number> {
    switch (bar.exchange) {
      case Exchange.Binance:
        return binance.getFundingRate(bar.symbol, openTime, bar.timeframe);
      case Exchange.Kucoin:
        return kucoin.getFundingRate(bar.symbol, openTime, bar.timeframe);
      case Exchange.Alpaca:
        return alpaca.getFundingRate();
    }
  }

  private getBarsSince(bar: Bar, startTime: number): Promise<Bar[]> {
    switch (bar.exchange) {
      case Exchange.Binance:
        return binance.getBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe);
      case Exchange.Kucoin:
        return kucoin.getBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe);
      case Exchange.Alpaca:
        return alpaca.getBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe, bar.feed);
    }
  }
}
