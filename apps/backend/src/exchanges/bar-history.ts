import { MS_PER_MINUTE } from '@constants';
import { AlpacaFeed, Bar, Exchange, ExchangeSymbol, Timeframe } from '@shared';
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

  public async getBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, newestBarCount: number, fetchLatest = false): Promise<Bar[]> {
    const { exchange, symbol, feed } = exchangeSymbol;
    if (exchange === Exchange.Alpaca && !feed) throw new Error('An Alpaca feed is required');

    let bars: Bar[] = await database.readBars(symbol, timeframe, exchange, newestBarCount, feed);
    const lastStoredBar: Bar | undefined = bars.at(-1);
    const barFetchTimeKey: string = `${exchange}_${symbol}_${timeframe}_${feed ?? ''}`;

    if (!lastStoredBar) {
      this.lastBarFetchTimes.delete(barFetchTimeKey);
    } else if (!this.lastBarFetchTimes.has(barFetchTimeKey)) {
      this.lastBarFetchTimes.set(barFetchTimeKey, await database.readLastBarFetchTime(symbol, timeframe, exchange, feed));
    }

    const lastBarFetchTime: number | undefined = this.lastBarFetchTimes.get(barFetchTimeKey);
    const isSip: boolean = exchange === Exchange.Alpaca && feed === AlpacaFeed.Sip;
    const barDelayMs: number = isSip ? this.SIP_DELAY_MS : this.BAR_UPDATE_DELAY_MS;

    if (fetchLatest || !lastStoredBar || this.isDownloadDue(lastStoredBar, lastBarFetchTime, barDelayMs)) {
      if (exchange === Exchange.Alpaca) {
        const lastCheckTime: number = lastBarFetchTime ?? lastStoredBar?.times.open ?? clock.now();
        const unhandledStockSplitIds: string[] = await alpaca.getUnhandledStockSplitIds(symbol, lastCheckTime);

        if (unhandledStockSplitIds.length) {
          await database.deleteBarHistory(symbol, exchange);
          await database.writeHandledStockSplitIds(symbol, unhandledStockSplitIds);
          this.lastBarFetchTimes.delete(barFetchTimeKey);
          bars = [];
        }
      }

      const downloadStartTime: number = clock.now();
      const missingBars: Bar[] = await this.getMissingBars(exchangeSymbol, timeframe, bars.at(-1));
      const latestFinalBarCloseTime: number = downloadStartTime - barDelayMs;
      const finalBars: Bar[] = missingBars.filter(
        (bar: Bar) => calcBarCloseTime(bar.times.open, bar.timeframe, bar.exchange) <= latestFinalBarCloseTime,
      );

      await database.writeBars(finalBars);
      await database.updateLastBarFetchTime(symbol, timeframe, exchange, downloadStartTime, feed);
      this.lastBarFetchTimes.set(barFetchTimeKey, downloadStartTime);
      bars = bars.concat(fetchLatest ? missingBars : finalBars).slice(-newestBarCount);
    }

    if (exchange !== Exchange.Alpaca) await this.exchanges[exchange].addFundingRates(bars);
    return bars;
  }

  private isDownloadDue(lastStoredBar: Bar, lastBarFetchTime: number | undefined, barDelayMs: number): boolean {
    const { timeframe, exchange, symbol, feed } = lastStoredBar;
    const now: number = clock.now();
    const minDownloadIntervalMs: number = timeframe.endsWith('m') ? 15 * MS_PER_MINUTE : 3 * timeframeToMilliseconds(timeframe);
    if (lastBarFetchTime !== undefined && now - lastBarFetchTime < minDownloadIntervalMs) return false;

    const startTime: number =
      lastBarFetchTime === undefined
        ? calcBarCloseTime(lastStoredBar.times.open, timeframe, exchange)
        : calcNextBarOpenTime(lastStoredBar, lastBarFetchTime - barDelayMs);
    const endTime: number = calcNextBarOpenTime(lastStoredBar, now - barDelayMs);

    if (startTime < endTime) {
      if (exchange !== Exchange.Alpaca) return true;
      if (alpaca.wasMarketOpenDuring(startTime, endTime, feed!)) return true;
    }

    this.exchanges[exchange].logBarsUpToDate(symbol);
    return false;
  }

  private async getMissingBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, lastStoredBar?: Bar): Promise<Bar[]> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const startTime: number = lastStoredBar?.times.open ?? calcStartTime(timeframe);
    const exchangeClient: BaseExchange = this.exchanges[exchange];
    const downloadedBars: Bar[] = await exchangeClient.fetchBarsFromStartUntilNow(symbol, startTime, timeframe, feed);
    // The exchange can repeat the last stored bar at the start of the download.
    return lastStoredBar && downloadedBars[0]?.times.open === startTime ? downloadedBars.slice(1) : downloadedBars;
  }
}

export default new BarHistory();
