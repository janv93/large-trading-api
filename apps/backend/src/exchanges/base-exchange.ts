import { AlpacaFeed, Bar, Bars, Exchange, Timeframe } from '@shared';
import { calcBarCloseTime } from '@utils';
import Base from '../base';

export default abstract class BaseExchange extends Base {
  abstract readonly exchange: Exchange;

  public abstract fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bars>;

  public getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bars> {
    return this.fetchBarsFromStartUntilNow(symbol, startTime, timeframe, feed);
  }

  public logBarsUpToDate(symbol: string): void {
    this.log(`${symbol} already up to date`);
  }

  protected getCompletedBars(bars: Bar[], timeframe: Timeframe, requestTime: number): Bar[] {
    if (!bars.length) return bars;
    const sortedBars: Bar[] = [...bars].sort((a, b) => a.openTime - b.openTime);
    const { openTime: newestOpenTime }: Bar = sortedBars[sortedBars.length - 1];

    if (calcBarCloseTime(newestOpenTime, timeframe, this.exchange) > requestTime) {
      return sortedBars.filter((bar) => bar.openTime < newestOpenTime);
    }

    return sortedBars;
  }

  protected createUrl(baseUrl: string, queryParams: any): string {
    const queryString: string = Object.keys(queryParams)
      .map((param: string) => `${param}=${queryParams[param]}`)
      .join('&');

    return queryString ? `${baseUrl}?${queryString}` : baseUrl;
  }

  protected logReceivedBars(bars: Bars): void {
    if (!bars.count) return;
    const firstDate: string = this.timestampToDate(bars.openTimes.at(0));
    const lastDate: string = this.timestampToDate(bars.openTimes.at(bars.count - 1));
    this.log(`${bars.count} ${bars.symbol} bars received - From ${firstDate} to ${lastDate}`);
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
