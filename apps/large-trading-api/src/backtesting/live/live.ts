import { Bar, Exchange, LiveLatestPrice, sleep } from '@shared';
import { Response } from 'express';
import * as path from 'path';
import { MessageChannel, Worker } from 'worker_threads';
import Base from '../../base';
import alpaca from '../../exchanges/alpaca';
import binance from '../../exchanges/binance';
import kucoin from '../../exchanges/kucoin';

export default class Live extends Base {
  private readonly pollingIntervalMs = 1000;

  public async run(
    tickers: Bar[][],
    strategyModulePath: string,
    strategyConfig: any,
    commission: number,
    onBars: (bars: Bar[]) => void,
    res: Response,
  ): Promise<void> {
    if (!tickers.length || res.destroyed || res.writableEnded) return;
    const clientDisconnected = new Promise<void>((resolve) => res.once('close', resolve));
    const stopped = new AbortController();
    const workers: Worker[] = [];
    const busyWorkers = new Set<Worker>();
    const workersByPriceSource = new Map<string, Map<Bar, Worker>>();

    try {
      for (const bars of tickers) {
        const worker: Worker = this.spawnWorker(bars, strategyModulePath, strategyConfig, commission);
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
        this.publishPricesUntilStopped(workersByBar, busyWorkers, stopped.signal),
      );

      await Promise.race([clientDisconnected, workerFailed]);
    } finally {
      stopped.abort();
      await Promise.all(workers.map((worker) => worker.terminate()));
    }
  }

  private spawnWorker(bars: Bar[], strategyModulePath: string, strategyConfig: any, commission: number): Worker {
    const { port1: barsPort, port2: workerBarsPort } = new MessageChannel();

    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { bars, strategyConfig, strategyModulePath, commission, barsPort: workerBarsPort },
      transferList: [workerBarsPort],
    });

    barsPort.on('message', async (startTime: number) => {
      try {
        barsPort.postMessage(await this.getBarsSince(bars[0], startTime));
      } catch (err: any) {
        this.logErr(`Missing ${bars[0].symbol} bars failed: ${err.message}`);
        barsPort.postMessage(null);
      }
    });

    return worker;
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
      this.logErr(`Live prices from ${bars[0].exchange} failed: ${err.message}`);
    }
  }

  private async isTrading(bar: Bar): Promise<boolean> {
    return bar.exchange === Exchange.Alpaca ? alpaca.isInSession(bar.feed) : true;
  }

  private getLatestPrices(bars: Bar[]): Promise<Map<string, LiveLatestPrice>> {
    switch (bars[0].exchange) {
      case Exchange.Binance:
        return binance.getLatestPrices(this.pollingIntervalMs);
      case Exchange.Kucoin:
        return kucoin.getLatestPrices(this.pollingIntervalMs);
      case Exchange.Alpaca:
        return alpaca.getLatestPrices(
          bars.map((bar: Bar) => bar.symbol),
          bars[0].feed,
          this.pollingIntervalMs,
        );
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
