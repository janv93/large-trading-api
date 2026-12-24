import { MS_PER_MINUTE } from '@constants';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { calcBarCloseTime, calcNextBarOpenTime, calcStartTime, clock, timeframeToMilliseconds } from '@utils';
import database from '../data/database';
import alpaca from './alpaca';
import BaseExchange from './base-exchange';
import binance from './binance';
import kucoin from './kucoin';

class BarHistory {
  private readonly exchanges = { [Exchange.Alpaca]: alpaca, [Exchange.Binance]: binance, [Exchange.Kucoin]: kucoin };
  private readonly lastBarFetchTimes = new Map<string, number | undefined>();
  private readonly BAR_UPDATE_DELAY_MS = 30_000;
  private readonly SIP_DELAY_MS = 15 * MS_PER_MINUTE;

  public async getBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, newestBarCount: number, fetchLatest = false): Promise<Bars> {
    const { exchange, symbol, feed } = exchangeSymbol;
    if (exchange === Exchange.Alpaca && !feed) throw new Error('An Alpaca feed is required');

    let bars: Bars = await database.readBars(symbol, timeframe, exchange, newestBarCount, feed);
    const lastStoredOpenTime: number | undefined = this.getLastOpenTime(bars);
    const barFetchTimeKey: string = `${exchange}_${symbol}_${timeframe}_${feed ?? ''}`;

    if (lastStoredOpenTime === undefined) {
      this.lastBarFetchTimes.delete(barFetchTimeKey);
    } else if (!this.lastBarFetchTimes.has(barFetchTimeKey)) {
      this.lastBarFetchTimes.set(barFetchTimeKey, await database.readLastBarFetchTime(symbol, timeframe, exchange, feed));
    }

    const lastBarFetchTime: number | undefined = this.lastBarFetchTimes.get(barFetchTimeKey);
    const isSip: boolean = exchange === Exchange.Alpaca && feed === AlpacaFeed.Sip;
    const barDelayMs: number = isSip ? this.SIP_DELAY_MS : this.BAR_UPDATE_DELAY_MS;

    if (fetchLatest || lastStoredOpenTime === undefined || this.isDownloadDue(bars, lastStoredOpenTime, lastBarFetchTime, barDelayMs)) {
      if (exchange === Exchange.Alpaca) {
        const lastCheckTime: number = lastBarFetchTime ?? lastStoredOpenTime ?? clock.now();
        const unhandledStockSplitIds: string[] = await alpaca.getUnhandledStockSplitIds(symbol, lastCheckTime);

        if (unhandledStockSplitIds.length) {
          await database.deleteBarHistory(symbol, exchange);
          await database.writeHandledStockSplitIds(symbol, unhandledStockSplitIds);
          this.lastBarFetchTimes.delete(barFetchTimeKey);
          bars = new Bars(exchangeSymbol, timeframe);
        }
      }

      const downloadStartTime: number = clock.now();
      const missingBars: Bars = await this.getMissingBars(exchangeSymbol, timeframe, this.getLastOpenTime(bars));
      const latestFinalBarCloseTime: number = downloadStartTime - barDelayMs;
      const finalBarIndices: number[] = missingBars
        .getIndices()
        .filter((i) => calcBarCloseTime(missingBars.openTimes.at(i), timeframe, exchange) <= latestFinalBarCloseTime);
      const finalBars: Bars = missingBars.select(finalBarIndices);

      await database.writeBars(finalBars);
      await database.updateLastBarFetchTime(symbol, timeframe, exchange, downloadStartTime, feed);
      this.lastBarFetchTimes.set(barFetchTimeKey, downloadStartTime);
      bars.update(fetchLatest ? missingBars : finalBars);
      bars = bars.getNewestBars(newestBarCount);
    }

    if (exchange !== Exchange.Alpaca) await this.exchanges[exchange].addFundingRates(bars);
    return bars;
  }

  private getLastOpenTime(bars: Bars): number | undefined {
    return bars.count ? bars.openTimes.at(bars.count - 1) : undefined;
  }

  private isDownloadDue(bars: Bars, lastStoredOpenTime: number, lastBarFetchTime: number | undefined, barDelayMs: number): boolean {
    const { timeframe, exchange, symbol, feed } = bars;
    const now: number = clock.now();
    const minDownloadIntervalMs: number = timeframe.endsWith('m') ? 15 * MS_PER_MINUTE : 3 * timeframeToMilliseconds(timeframe);
    if (lastBarFetchTime !== undefined && now - lastBarFetchTime < minDownloadIntervalMs) return false;

    const startTime: number =
      lastBarFetchTime === undefined
        ? calcBarCloseTime(lastStoredOpenTime, timeframe, exchange)
        : calcNextBarOpenTime(lastStoredOpenTime, timeframe, exchange, lastBarFetchTime - barDelayMs);
    const endTime: number = calcNextBarOpenTime(lastStoredOpenTime, timeframe, exchange, now - barDelayMs);

    if (startTime < endTime) {
      if (exchange !== Exchange.Alpaca) return true;
      if (alpaca.wasMarketOpenDuring(startTime, endTime, feed!)) return true;
    }

    this.exchanges[exchange].logBarsUpToDate(symbol);
    return false;
  }

  private async getMissingBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, lastStoredOpenTime?: number): Promise<Bars> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const startTime: number = lastStoredOpenTime ?? calcStartTime(timeframe);
    const exchangeClient: BaseExchange = this.exchanges[exchange];
    const downloadedBars: Bars = await exchangeClient.fetchBarsFromStartUntilNow(symbol, startTime, timeframe, feed);
    // The exchange can repeat the last stored bar at the start of the download.
    const newBarIndices: number[] = downloadedBars
      .getIndices()
      .filter((i) => lastStoredOpenTime === undefined || downloadedBars.openTimes.at(i) > lastStoredOpenTime);
    return downloadedBars.select(newBarIndices);
  }
}

export default new BarHistory();
