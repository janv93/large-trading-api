import { AlpacaFeed, Bars, Exchange, Timeframe } from '@shared';
import { TimeRange } from '@interfaces';
import { clock, getCompletedBarIndices, isInTimeRange, splitTimeRange } from '@utils';
import Base from '../base';

export default abstract class BaseExchange extends Base {
  abstract readonly exchange: Exchange;

  public abstract getMaxRequestDuration(timeframe: Timeframe): number;

  public abstract getNewestBars(symbol: string, timeframe: Timeframe, endTime: number, feed?: AlpacaFeed): Promise<Bars>;

  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bars> {
    const timeRange: TimeRange = await this.getTimeRangeAfterPause(symbol, timeframe, { startTime, endTime: clock.now() }, feed);
    return this.getBarsInParallel(symbol, timeframe, timeRange, feed);
  }

  public async getBarsInParallel(symbol: string, timeframe: Timeframe, timeRange: TimeRange, feed?: AlpacaFeed): Promise<Bars> {
    const requestRanges: TimeRange[] = splitTimeRange(timeRange, this.getMaxRequestDuration(timeframe));

    const barsByRequest: Bars[] = await Promise.all(
      requestRanges.map((requestRange) => this.getBars(symbol, timeframe, requestRange, feed)),
    );

    const bars = new Bars({ exchange: this.exchange, symbol, feed }, timeframe);
    barsByRequest.forEach((requestedBars) => bars.append(requestedBars));
    this.logReceivedBars(bars);
    return bars;
  }

  public async getFirstOpenTime(symbol: string, timeframe: Timeframe, startTime: number, feed?: AlpacaFeed): Promise<number | undefined> {
    const firstBars: Bars = await this.getFirstBars(symbol, timeframe, startTime, feed);
    return firstBars.lengthAtIndex ? Math.min(...firstBars.openTimes.getValues()) : undefined;
  }

  public logBarsUpToDate(symbol: string): void {
    this.log(`${symbol} already up to date`);
  }

  protected abstract getBars(symbol: string, timeframe: Timeframe, timeRange: TimeRange, feed?: AlpacaFeed): Promise<Bars>;

  protected abstract getFirstBars(symbol: string, timeframe: Timeframe, startTime: number, feed?: AlpacaFeed): Promise<Bars>;

  protected getSortedCompletedBars(bars: Bars, timeRange: TimeRange, requestTime: number): Bars {
    const completedBarIndices: number[] = getCompletedBarIndices(bars, requestTime);
    return bars.select(completedBarIndices.filter((i) => isInTimeRange(bars.openTimes.at(i), timeRange))).getSortedUniqueBars();
  }

  protected createUrl(baseUrl: string, queryParams: any): string {
    const queryString: string = Object.keys(queryParams)
      .map((param: string) => `${param}=${queryParams[param]}`)
      .join('&');

    return queryString ? `${baseUrl}?${queryString}` : baseUrl;
  }

  protected logReceivedBars(bars: Bars): void {
    if (!bars.lengthAtIndex) return;
    const firstDate: string = this.timestampToDate(bars.openTimes.at(0));
    const lastDate: string = this.timestampToDate(bars.openTimes.at(bars.index));
    this.log(`${bars.lengthAtIndex} ${bars.symbol} bars received - From ${firstDate} to ${lastDate}`);
  }

  private async getTimeRangeAfterPause(symbol: string, timeframe: Timeframe, timeRange: TimeRange, feed?: AlpacaFeed): Promise<TimeRange> {
    const { startTime, endTime } = timeRange;
    if (endTime - startTime <= this.getMaxRequestDuration(timeframe)) return timeRange;
    const firstOpenTime: number | undefined = await this.getFirstOpenTime(symbol, timeframe, startTime, feed);
    return { startTime: Math.min(firstOpenTime ?? endTime, endTime), endTime };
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
