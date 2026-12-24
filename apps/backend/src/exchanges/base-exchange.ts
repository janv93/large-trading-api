import { AlpacaFeed, Bar, Bars, Exchange, Timeframe } from '@shared';
import { calcBarCloseTime } from '@utils';
import Base from '../base';

export default abstract class BaseExchange extends Base {
  abstract readonly exchange: Exchange;

  public abstract fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bars>;

  public logBarsUpToDate(symbol: string): void {
    this.log(`${symbol} already up to date`);
  }

  protected getSortedCompletedBars(bars: Bar[], timeframe: Timeframe, requestTime: number): Bar[] {
    const completedBars: Bar[] = bars.filter((bar) => calcBarCloseTime(bar.openTime, timeframe, this.exchange) <= requestTime);
    return completedBars.sort((a, b) => a.openTime - b.openTime);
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
    const lastDate: string = this.timestampToDate(bars.openTimes.at(bars.index));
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
