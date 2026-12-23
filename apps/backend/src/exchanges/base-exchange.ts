import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import { calcBarCloseTime } from '@utils';
import Base from '../base';

export default abstract class BaseExchange extends Base {
  abstract readonly exchange: Exchange;

  public abstract fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bar[]>;

  public logBarsUpToDate(symbol: string): void {
    this.log(`${symbol} already up to date`);
  }

  protected cutOngoingBar(bars: Bar[], requestTime: number): Bar[] {
    if (!bars.length) return bars;
    const lastBar: Bar = bars[bars.length - 1];

    if (calcBarCloseTime(lastBar.times.open, lastBar.timeframe, lastBar.exchange) > requestTime) {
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
