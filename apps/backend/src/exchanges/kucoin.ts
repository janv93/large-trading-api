import { Bar, Exchange, Timeframe } from '@shared';
import { FundingPayment, LiveLatestPrice, RateLimitBudgetReport } from '@interfaces';
import axios, { AxiosResponse } from 'axios';
import clock from '@clock';
import database from '../data/database';
import FuturesExchange from './futures-exchange';
import RateLimiter from './rate-limiter';
import { calcStartTime, createUrl, cutOngoingBar, getFinalBars, timeframeToMilliseconds, timeframeToMinutes, timestampsToDateRange } from '@utils';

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
      this.getCheckedData(response).map((ticker: any) => [ticker.symbol, { price: Number(ticker.price), time: ticker.ts / 1_000_000 }]),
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

  public async fetchBars(symbol: string, timeframe: Timeframe, startTime: number): Promise<Bar[]> {
    const baseUrl = 'https://api-futures.kucoin.com/api/v1/kline/query';

    const query = {
      granularity: timeframeToMinutes(timeframe),
      symbol: symbol,
      from: startTime,
    };

    const barUrl = createUrl(baseUrl, query);

    this.log('GET ' + barUrl);

    const requestTime: number = clock.now();
    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(barUrl));
    const data: any[] = this.getCheckedData(response);
    return data.length ? cutOngoingBar(this.mapBars(symbol, timeframe, data), requestTime) : [];
  }

  /**
   * get startTime to now timeframes
   */
  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe): Promise<Bar[]> {
    if (!(await this.isValidSymbol(symbol))) throw new Error('Invalid symbol');
    const bars: Bar[] = [];
    let nextStart: number = startTime;

    while (true) {
      const newBars: Bar[] = await this.fetchBars(symbol, timeframe, nextStart);
      bars.push(...newBars);
      if (newBars.length < 200) break;
      nextStart = newBars.at(-1)!.times.open + timeframeToMilliseconds(timeframe);
    }

    if (!bars.length) return [];
    const dateRange: string = timestampsToDateRange(bars[0].times.open, bars[bars.length - 1].times.open);
    this.log(`Received total of ${bars.length} bars: ${dateRange}`);

    bars.sort((a, b) => a.times.open - b.times.open);
    await this.addFundingRates(bars);
    return bars;
  }

  /**
   * initialize database with bars from predefined start date until now
   * allows to cache already requested bars and only request recent bars
   */
  public async initBarsDatabase(symbol: string, timeframe: Timeframe): Promise<Bar[]> {
    const startTime = calcStartTime(timeframe);
    const downloadStartTime: number = clock.now();
    const dbBars = await database.readBars(symbol, timeframe, this.exchange);

    if (!dbBars?.length) {
      const newBars = await this.getBarsFromStartUntilNow(symbol, startTime, timeframe);

      if (newBars.length) {
        const finalBars: Bar[] = getFinalBars(newBars, downloadStartTime);
        await database.writeBars(finalBars);
        this.log('Database initialized with ' + finalBars.length + ' bars');
      }

      return newBars;
    } else {
      const lastBar = dbBars[dbBars.length - 1];
      const newBars = await this.getBarsFromStartUntilNow(symbol, lastBar.times.open, timeframe);
      newBars.shift(); // remove first bar, since it's the same as last of dbBars
      const finalBars: Bar[] = getFinalBars(newBars, downloadStartTime);
      this.log(`Added ${finalBars.length} new bars to the database`);
      await database.writeBars(finalBars);
      await this.addFundingRates(dbBars);
      const mergedBars = dbBars.concat(newBars);
      return mergedBars;
    }
  }

  protected async fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const fundingPayments: FundingPayment[] = [];
    let nextEndTime: number = endTime;

    const url = 'https://api-futures.kucoin.com/api/v1/contract/funding-rates';

    while (true) {
      const params = { symbol, from: startTime, to: nextEndTime };
      this.log('GET ' + createUrl(url, params));
      const response: AxiosResponse = await this.rateLimiter.send(5, () => axios.get(url, { params }));

      const entries: any[] = this.getCheckedData(response) ?? [];
      fundingPayments.push(...entries.map((entry: any) => ({ time: entry.timepoint, rate: entry.fundingRate })));
      if (entries.length < 100) return fundingPayments.sort((a: FundingPayment, b: FundingPayment) => a.time - b.time);
      nextEndTime = entries.at(-1).timepoint - 1;
    }
  }

  private mapBars(symbol: string, timeframe: Timeframe, bars: any[]): Bar[] {
    return bars.map((k) => {
      return {
        symbol,
        exchange: this.exchange,
        timeframe,
        times: {
          open: k[0],
        },
        prices: {
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
        },
        volume: Number(k[5]),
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
