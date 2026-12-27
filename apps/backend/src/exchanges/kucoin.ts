import { BarPrices, Bars, Exchange, Timeframe } from '@shared';
import { FundingPayment, LivePriceTick, RateLimitBudgetReport } from '@interfaces';
import axios, { AxiosResponse } from 'axios';
import { NS_PER_MS } from '@constants';
import FuturesExchange from './futures-exchange';
import RateLimiter from './rate-limiter';
import { clock, timeframeToMilliseconds, timeframeToMinutes } from '@utils';

class Kucoin extends FuturesExchange {
  readonly exchange = Exchange.Kucoin;

  private readonly rateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Rate limit reached, waiting'),
  );

  public async fetchPriceTicks(timeoutMs: number): Promise<Map<string, LivePriceTick>> {
    const response: AxiosResponse = await this.rateLimiter.send(5, () =>
      axios.get('https://api-futures.kucoin.com/api/v1/allTickers', { signal: AbortSignal.timeout(timeoutMs) }),
    );

    return new Map(
      this.getCheckedData(response).map((ticker: any) => [ticker.symbol, { price: Number(ticker.price), time: ticker.ts / NS_PER_MS }]),
    );
  }

  public async fetchSymbols(): Promise<string[]> {
    const URL = 'https://api-futures.kucoin.com/api/v1/contracts/active';
    this.log('GET ' + URL);
    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(URL));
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
   * fetch startTime to now timeframes
   */
  public async fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe): Promise<Bars> {
    if (!(await this.isValidSymbol(symbol))) throw new Error('Invalid symbol');
    const bars = new Bars({ exchange: this.exchange, symbol }, timeframe);
    let nextStartTime: number = startTime;

    while (true) {
      const pageBars: Bars = await this.fetchBars(symbol, timeframe, nextStartTime);
      bars.append(pageBars);
      if (pageBars.lengthAtIndex < 200) break;
      nextStartTime = pageBars.openTimes.at(pageBars.index) + timeframeToMilliseconds(timeframe);
    }

    const sortedBars: Bars = bars.getSortedUniqueBars();
    this.logReceivedBars(sortedBars);
    return sortedBars;
  }

  protected async fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const fundingPayments: FundingPayment[] = [];
    let nextEndTime: number = endTime;

    const URL = 'https://api-futures.kucoin.com/api/v1/contract/funding-rates';

    while (true) {
      const queryParams = { symbol, from: startTime, to: nextEndTime };
      this.log('GET ' + this.createUrl(URL, queryParams));
      const response: AxiosResponse = await this.rateLimiter.send(5, () => axios.get(URL, { params: queryParams }));

      const entries: any[] = this.getCheckedData(response) ?? [];
      fundingPayments.push(...entries.map((entry: any) => ({ time: entry.timepoint, rate: entry.fundingRate })));
      if (entries.length < 100) return fundingPayments.sort((a: FundingPayment, b: FundingPayment) => a.time - b.time);
      nextEndTime = entries.at(-1).timepoint - 1;
    }
  }

  private async fetchBars(symbol: string, timeframe: Timeframe, startTime: number): Promise<Bars> {
    const URL = 'https://api-futures.kucoin.com/api/v1/kline/query';
    const queryParams = { granularity: timeframeToMinutes(timeframe), symbol, from: startTime };
    this.log('GET ' + this.createUrl(URL, queryParams));

    const requestTime: number = clock.now();
    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(URL, { params: queryParams }));
    return this.getSortedCompletedBars(this.createBars(symbol, timeframe, this.getCheckedData(response)), requestTime);
  }

  private createBars(symbol: string, timeframe: Timeframe, klines: any[]): Bars {
    const bars = new Bars({ exchange: this.exchange, symbol }, timeframe);

    klines.forEach((kline: any) => {
      const prices: BarPrices = { open: Number(kline[1]), high: Number(kline[2]), low: Number(kline[3]), close: Number(kline[4]) };
      bars.add(kline[0], prices, Number(kline[5]));
    });

    return bars;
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
