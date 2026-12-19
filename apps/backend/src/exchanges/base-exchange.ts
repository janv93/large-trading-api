import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import clock from '@clock';
import { MS_PER_MINUTE } from '@constants';
import Base from '../base';
import database from '../data/database';
import { calcBarCloseTime, calcStartTime, timeframeToMilliseconds } from '@utils';

export default abstract class BaseExchange extends Base {
  abstract readonly exchange: Exchange;
  private readonly MAX_BAR_UPDATE_DELAY_MS = 30_000;

  public abstract fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bar[]>;

  protected async addMissingBars(
    symbol: string,
    timeframe: Timeframe,
    storedBars: Bar[],
    newestBarCount: number,
    feed?: AlpacaFeed,
  ): Promise<Bar[]> {
    const downloadStartTime: number = clock.now();
    const missingBars: Bar[] = await this.fetchMissingBars(symbol, timeframe, storedBars, feed);
    await this.writeFinalBars(symbol, missingBars, downloadStartTime);
    return storedBars.concat(missingBars).slice(-newestBarCount);
  }

  protected async fetchMissingBars(symbol: string, timeframe: Timeframe, storedBars: Bar[], feed?: AlpacaFeed): Promise<Bar[]> {
    const lastStoredBar: Bar | undefined = storedBars.at(-1);
    const startTime: number = lastStoredBar?.times.open ?? calcStartTime(timeframe);
    const downloadedBars: Bar[] = await this.fetchBarsFromStartUntilNow(symbol, startTime, timeframe, feed);
    return lastStoredBar ? downloadedBars.slice(1) : downloadedBars; // remove first bar, since it's the same as the last stored bar
  }

  protected async writeFinalBars(symbol: string, bars: Bar[], downloadStartTime: number): Promise<void> {
    const finalBars: Bar[] = bars.filter(
      (bar: Bar) => calcBarCloseTime(bar.times.open, bar.timeframe, bar.exchange) + this.MAX_BAR_UPDATE_DELAY_MS <= downloadStartTime,
    );

    await database.writeBars(finalBars);
    this.log(`${finalBars.length} new ${symbol} bars added to database`);
  }

  protected cutOngoingBar(bars: Bar[], requestTime: number): Bar[] {
    if (!bars.length) return bars;
    const lastBar: Bar = bars[bars.length - 1];

    if (calcBarCloseTime(lastBar.times.open, lastBar.timeframe, lastBar.exchange) > requestTime) {
      return bars.slice(0, -1);
    }

    return bars;
  }

  protected isBarOutdated(timeframe: Timeframe, lastOpenTime: number, lastFetchTime?: number): boolean {
    const unit = timeframe.slice(-1);
    const now = clock.now();
    const timeframeMs = timeframeToMilliseconds(timeframe);

    // e.g. if timeframe 1h and last fetch < 1h ago there are no new bars
    if (lastFetchTime && now - lastFetchTime < timeframeMs) return false;

    const timeSinceLastOpen: number = now - lastOpenTime;

    switch (unit) {
      case 'm':
        return timeSinceLastOpen > 15 * MS_PER_MINUTE; // 15 min
      default:
        return timeSinceLastOpen > 3 * timeframeMs; // 3 timeframes for anything > minutes
    }
  }

  protected createUrl(baseUrl: string, queryParams: any): string {
    const queryString: string = Object.keys(queryParams)
      .map((param: string) => `${param}=${queryParams[param]}`)
      .join('&');

    return queryString ? `${baseUrl}?${queryString}` : baseUrl;
  }

  protected logReceivedBars(symbol: string, bars: Bar[]): void {
    const firstDate: string = this.timestampToDate(bars[0].times.open);
    const lastDate: string = this.timestampToDate(bars.at(-1)!.times.open);
    this.log(`${bars.length} ${symbol} bars received - From ${firstDate} to ${lastDate}`);
  }

  private timestampToDate(timestamp: number): string {
    return new Date(timestamp).toLocaleString('de-DE', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
