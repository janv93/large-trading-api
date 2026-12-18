import { Bar, Exchange, Timeframe } from '@shared';
import { FundingPayment, LiveLatestPrice, RateLimitBudgetReport } from '@interfaces';
import axios, { AxiosResponse } from 'axios';
import clock from '@clock';
import { NS_PER_MS } from '@constants';
import FuturesExchange from './futures-exchange';
import RateLimiter from './rate-limiter';
import { timeframeToMilliseconds, timeframeToMinutes } from '@utils';

class Kucoin extends FuturesExchange {
  readonly exchange = Exchange.Kucoin;

  private readonly rateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Rate limit reached, waiting'),
  );

  public async fetchLatestPrices(timeoutMs: number): Promise<Map<string, LiveLatestPrice>> {
    const response: AxiosResponse = await this.rateLimiter.send(5, () =>
      axios.get('https://api-futures.kucoin.com/api/v1/allTickers', { signal: AbortSignal.timeout(timeoutMs) }),
    );

    return new Map(
      this.getCheckedData(response).map((ticker: any) => [ticker.symbol, { price: Number(ticker.price), time: ticker.ts / NS_PER_MS }]),
    );
  }

  public async fetchSymbols(): Promise<string[]> {
    const url = 'https://api-futures.kucoin.com/api/v1/contracts/active';
    this.log('GET ' + url);
    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(url));
    return this.getCheckedData(response)
      .map((contract: any) => contract.symbol)
      .sort();
  }

  public async isValidSymbol(symbol: string): Promise<boolean> {
    const url = `https://api-futures.kucoin.com/api/v1/contracts/${symbol}`;
    this.log('GET ' + url);
    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(url));
    return response.data.code !== '404000' && !!this.getCheckedData(response);
  }

  /**
   * get startTime to now timeframes
   */
  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe): Promise<Bar[]> {
    if (!(await this.isValidSymbol(symbol))) throw new Error('Invalid symbol');
    const bars: Bar[] = [];
    let nextStartTime: number = startTime;

    while (true) {
      const pageBars: Bar[] = await this.fetchBars(symbol, timeframe, nextStartTime);
      bars.push(...pageBars);
      if (pageBars.length < 200) break;
      nextStartTime = pageBars.at(-1)!.times.open + timeframeToMilliseconds(timeframe);
    }

    if (!bars.length) return [];
    bars.sort((a, b) => a.times.open - b.times.open);
    this.logReceivedBars(symbol, bars);
    await this.addFundingRates(bars);
    return bars;
  }

  protected async fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const fundingPayments: FundingPayment[] = [];
    let nextEndTime: number = endTime;

    const url = 'https://api-futures.kucoin.com/api/v1/contract/funding-rates';

    while (true) {
      const params = { symbol, from: startTime, to: nextEndTime };
      this.log('GET ' + this.createUrl(url, params));
      const response: AxiosResponse = await this.rateLimiter.send(5, () => axios.get(url, { params }));

      const entries: any[] = this.getCheckedData(response) ?? [];
      fundingPayments.push(...entries.map((entry: any) => ({ time: entry.timepoint, rate: entry.fundingRate })));
      if (entries.length < 100) return fundingPayments.sort((a: FundingPayment, b: FundingPayment) => a.time - b.time);
      nextEndTime = entries.at(-1).timepoint - 1;
    }
  }

  private async fetchBars(symbol: string, timeframe: Timeframe, startTime: number): Promise<Bar[]> {
    const url = 'https://api-futures.kucoin.com/api/v1/kline/query';
    const params = { granularity: timeframeToMinutes(timeframe), symbol, from: startTime };
    this.log('GET ' + this.createUrl(url, params));

    const requestTime: number = clock.now();
    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(url, { params }));
    return this.cutOngoingBar(this.mapBars(symbol, timeframe, this.getCheckedData(response)), requestTime);
  }

  private mapBars(symbol: string, timeframe: Timeframe, klines: any[]): Bar[] {
    return klines.map((kline: any) => {
      return {
        symbol,
        exchange: this.exchange,
        timeframe,
        times: {
          open: kline[0],
        },
        prices: {
          open: Number(kline[1]),
          high: Number(kline[2]),
          low: Number(kline[3]),
          close: Number(kline[4]),
        },
        volume: Number(kline[5]),
        fundingRate: 0,
        backtest: { signals: [] },
      };
    });
  }

  private getBudgetReport(response: AxiosResponse): RateLimitBudgetReport | undefined {
    const remainingWeight: string | undefined = response.headers['gw-ratelimit-remaining'];
    if (remainingWeight === undefined) return undefined;
    return { remainingWeight: Number(remainingWeight), resetTime: clock.now() + Number(response.headers['gw-ratelimit-reset']) };
  }

  private getCheckedData(response: AxiosResponse): any {
    if (response.data.code !== '200000') throw new Error(response.data.msg);
    return response.data.data;
  }
}

export default new Kucoin();
