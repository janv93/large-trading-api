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

  protected cutOngoingBar(bars: Bar[], timeframe: Timeframe, requestTime: number): Bar[] {
    if (!bars.length) return bars;
    const lastBar: Bar = bars[bars.length - 1];

    if (calcBarCloseTime(lastBar.openTime, timeframe, this.exchange) > requestTime) {
      return bars.slice(0, -1);
    }

    return bars;
  }

  protected createUrl(baseUrl: string, queryParams: any): string {
    const queryString: string = Object.keys(queryParams)
      .map((param: string) => `${param}=${queryParams[param]}`)
      .join('&');

    return queryString ? `${baseUrl}?${queryString}` : baseUrl;
  }

  protected logReceivedBars(bars: Bars): void {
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
