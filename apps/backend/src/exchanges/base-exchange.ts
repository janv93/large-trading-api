import { AlpacaFeed, Bar, Bars, Exchange, Timeframe } from '@shared';
import { calcBarCloseTime } from '@utils';
import Base from '../base';

export default abstract class BaseExchange extends Base {
  abstract readonly exchange: Exchange;

  public abstract fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bar[]>;

  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bars> {
    const bars = new Bars({ exchange: this.exchange, symbol, feed }, timeframe);
    const fetchedBars: Bar[] = await this.fetchBarsFromStartUntilNow(symbol, startTime, timeframe, feed);
    fetchedBars.forEach((bar: Bar) => bars.add(bar));
    return bars;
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

  protected logReceivedBars(symbol: string, bars: Bar[]): void {
    const firstDate: string = this.timestampToDate(bars[0].openTime);
    const lastDate: string = this.timestampToDate(bars.at(-1)!.openTime);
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
