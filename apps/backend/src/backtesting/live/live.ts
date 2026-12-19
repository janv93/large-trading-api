import { Bar, Exchange, StrategyParams } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';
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
  private readonly POLLING_INTERVAL_MS = 1000;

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
        this.publishPriceTicksUntilStopped(workersByBar, busyWorkers, abortController.signal),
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
    this.answerRequests(
      fundingPort,
      (timeRange: LiveFundingTimeRange) => this.getFundingRate(bars[0], timeRange),
      `${bars[0].symbol} funding`,
    );

    return worker;
  }

  private answerRequests<T>(port: MessagePort, getAnswer: (request: T) => Promise<unknown>, description: string): void {
    port.on('message', async (request: T) => {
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

  private async publishPriceTicksUntilStopped(
    workersByBar: Map<Bar, Worker>,
    busyWorkers: Set<Worker>,
    stopSignal: AbortSignal,
  ): Promise<void> {
    while (!stopSignal.aborted) {
      await this.publishPriceTicks(workersByBar, busyWorkers);
      await sleep(this.POLLING_INTERVAL_MS);
    }
  }

  private async publishPriceTicks(workersByBar: Map<Bar, Worker>, busyWorkers: Set<Worker>): Promise<void> {
    const bars: Bar[] = [...workersByBar.keys()];

    try {
      if (!(await this.isTrading(bars[0]))) return;
      const priceTicks: Map<string, LivePriceTick> = await this.getPriceTicks(bars);

      workersByBar.forEach((worker: Worker, bar: Bar) => {
        const priceTick: LivePriceTick | undefined = priceTicks.get(bar.symbol);

        if (priceTick && !busyWorkers.has(worker)) {
          busyWorkers.add(worker);
          worker.postMessage(priceTick);
        }
      });
    } catch (err: any) {
      this.logErr(`Live price ticks from ${bars[0].exchange} failed: ${this.getErrorMessage(err)}`);
    }
  }

  private async isTrading(bar: Bar): Promise<boolean> {
    return bar.exchange === Exchange.Alpaca ? alpaca.isInSession(bar.feed) : true;
  }

  private getPriceTicks(bars: Bar[]): Promise<Map<string, LivePriceTick>> {
    switch (bars[0].exchange) {
      case Exchange.Binance:
        return binance.fetchPriceTicks(this.POLLING_INTERVAL_MS);
      case Exchange.Kucoin:
        return kucoin.fetchPriceTicks(this.POLLING_INTERVAL_MS);
      case Exchange.Alpaca:
        return alpaca.fetchPriceTicks(
          bars.map((b: Bar) => b.symbol),
          bars[0].feed,
          this.POLLING_INTERVAL_MS,
        );
    }
  }

  private getFundingRate(bar: Bar, { startTime, endTime }: LiveFundingTimeRange): Promise<number> {
    switch (bar.exchange) {
      case Exchange.Binance:
        return binance.getFundingRate(bar.symbol, startTime, endTime);
      case Exchange.Kucoin:
        return kucoin.getFundingRate(bar.symbol, startTime, endTime);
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
        return alpaca.fetchBarsFromStartUntilNow(bar.symbol, startTime, bar.timeframe, bar.feed);
    }
  }
}
