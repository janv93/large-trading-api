import { Bar, Exchange, Timeframe } from '@shared';
import { FundingPayment, LivePriceTick, RateLimitBudgetReport } from '@interfaces';
import axios, { AxiosResponse } from 'axios';
import { clock } from '@utils';
import { MS_PER_DAY, MS_PER_MINUTE, MS_PER_SECOND } from '@constants';
import database from '../data/database';
import FuturesExchange from './futures-exchange';
import RateLimiter from './rate-limiter';

class Binance extends FuturesExchange {
  readonly exchange = Exchange.Binance;
  private readonly USD_QUOTE_ASSETS: string[] = ['USDT', 'BUSD', 'USDC'];
  private readonly BARS_PER_REQUEST = 1000;
  private readonly FUNDING_PAYMENTS_PER_REQUEST = 1000;
  private rateLimiter?: Promise<RateLimiter>;
  private fundingResponseTimes: number[] = [];

  /** funding requests have their own limit, which Binance reports neither in its responses nor in its exchange info, so the limit from its docs is counted locally */
  private readonly fundingRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getFundingBudgetReport(response),
    () => this.logWarn('Funding rate limit reached, waiting'),
  );

  public async fetchPriceTicks(timeoutMs: number): Promise<Map<string, LivePriceTick>> {
    const rateLimiter: RateLimiter = await this.getRateLimiter();

    const response: AxiosResponse = await rateLimiter.send(2, () =>
      axios.get('https://fapi.binance.com/fapi/v2/ticker/price', { signal: AbortSignal.timeout(timeoutMs) }),
    );

    return new Map(response.data.map((ticker: any) => [ticker.symbol, { price: Number(ticker.price), time: ticker.time }]));
  }

  /**
   * fetch startTime to now timeframes
   */
  public async fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe): Promise<Bar[]> {
    const bars: Bar[] = [];
    let nextStartTime: number = startTime;

    while (true) {
      const pageBars: Bar[] = await this.fetchBars(symbol, timeframe, nextStartTime);
      bars.push(...pageBars);
      if (pageBars.length < this.BARS_PER_REQUEST) break;
      nextStartTime = pageBars.at(-1)!.times.open + 1;
    }

    if (!bars.length) return [];
    bars.sort((a, b) => a.times.open - b.times.open);
    this.logReceivedBars(symbol, bars);
    return bars;
  }

  public async getPairs(): Promise<string[]> {
    this.log(`Get binance usd pairs`);
    const storedSymbols: string[] | null = await database.readBinanceSymbolsIfUpToDate();
    if (storedSymbols) return storedSymbols;
    const pairs: string[] = await this.fetchPairs();
    await database.updateBinanceSymbols(pairs);
    return pairs;
  }

  // 'btc' to e.g. 'BTCUSDT' or 'BTCBUSD'
  public symbolsToPairs(symbols: string[], pairList: string[]): Array<string | undefined> {
    return symbols.map((symbol: string) => this.symbolToPair(symbol, pairList));
  }

  public symbolToPair(symbol: string, pairList: string[]): string | undefined {
    return this.USD_QUOTE_ASSETS.map((quoteAsset: string) => symbol.toUpperCase() + quoteAsset).find((pair: string) =>
      pairList.includes(pair),
    );
  }

  protected async fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const fundingPayments: FundingPayment[] = [];
    let nextStartTime: number = startTime;

    const URL = 'https://fapi.binance.com/fapi/v1/fundingRate';

    while (true) {
      const queryParams = { symbol, startTime: nextStartTime, endTime, limit: this.FUNDING_PAYMENTS_PER_REQUEST };
      this.log('GET ' + this.createUrl(URL, queryParams));
      const response: AxiosResponse = await this.fundingRateLimiter.send(1, () => axios.get(URL, { params: queryParams }));

      fundingPayments.push(...response.data.map((entry: any) => ({ time: entry.fundingTime, rate: Number(entry.fundingRate) })));
      if (response.data.length < this.FUNDING_PAYMENTS_PER_REQUEST) return fundingPayments;
      nextStartTime = response.data.at(-1).fundingTime + 1;
    }
  }

  private async fetchBars(symbol: string, timeframe: Timeframe, startTime: number): Promise<Bar[]> {
    const URL = 'https://fapi.binance.com/fapi/v1/klines';
    const queryParams = { limit: this.BARS_PER_REQUEST, interval: timeframe, symbol, startTime };
    this.log('GET ' + this.createUrl(URL, queryParams));

    const rateLimiter: RateLimiter = await this.getRateLimiter();
    const requestTime: number = clock.now();
    const response: AxiosResponse = await rateLimiter.send(5, () => axios.get(URL, { params: queryParams }));
    return this.cutOngoingBar(this.mapBars(symbol, timeframe, response.data), requestTime);
  }

  private async fetchPairs(): Promise<string[]> {
    const URL = 'https://fapi.binance.com/fapi/v1/exchangeInfo';
    this.log('GET ' + URL);
    const rateLimiter: RateLimiter = await this.getRateLimiter();
    const response: AxiosResponse = await rateLimiter.send(1, () => axios.get(URL));

    return response.data.symbols
      .filter(
        (contract: any) =>
          contract.contractType === 'PERPETUAL' && contract.status === 'TRADING' && this.USD_QUOTE_ASSETS.includes(contract.quoteAsset),
      )
      .map((contract: any) => contract.symbol)
      .sort();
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
        numberOfTrades: kline[8],
        fundingRate: 0,
        backtest: { signals: [] },
      };
    });
  }

  private async getRateLimiter(): Promise<RateLimiter> {
    this.rateLimiter ??= this.createRateLimiter();

    try {
      return await this.rateLimiter;
    } catch (err) {
      this.rateLimiter = undefined;
      throw err;
    }
  }

  private async createRateLimiter(): Promise<RateLimiter> {
    const rateLimit: any = await this.getRateLimit();
    const windowMs: number = rateLimit.intervalNum * { SECOND: MS_PER_SECOND, MINUTE: MS_PER_MINUTE, DAY: MS_PER_DAY }[rateLimit.interval];
    const usedWeightHeader = `x-mbx-used-weight-${rateLimit.intervalNum}${rateLimit.interval[0].toLowerCase()}`;

    return new RateLimiter(
      (response: AxiosResponse) => this.getBudgetReport(response, rateLimit.limit, windowMs, usedWeightHeader),
      () => this.logWarn('Rate limit reached, waiting'),
    );
  }

  private async getRateLimit(): Promise<any> {
    const storedRateLimit: any = await database.readBinanceRateLimit();
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);
    if (storedRateLimit?.updatedAt > oneDayAgo) return storedRateLimit;

    try {
      const rateLimit: any = await this.fetchRateLimit();
      await database.updateBinanceRateLimit(rateLimit);
      return rateLimit;
    } catch (err) {
      if (storedRateLimit) return storedRateLimit;
      throw err;
    }
  }

  private async fetchRateLimit(): Promise<any> {
    const URL = 'https://fapi.binance.com/fapi/v1/exchangeInfo';
    this.log('GET ' + URL);
    const response: AxiosResponse = await axios.get(URL);
    return response.data.rateLimits.find((rateLimit: any) => rateLimit.rateLimitType === 'REQUEST_WEIGHT');
  }

  private getBudgetReport(
    response: AxiosResponse,
    limit: number,
    windowMs: number,
    usedWeightHeader: string,
  ): RateLimitBudgetReport | undefined {
    const usedWeight: string | undefined = response.headers[usedWeightHeader];
    if (usedWeight === undefined) return undefined;
    const serverTime: number = Date.parse(response.headers.date);
    return { remainingWeight: limit - Number(usedWeight), resetTime: clock.now() + windowMs - (serverTime % windowMs) };
  }

  private getFundingBudgetReport(response: AxiosResponse): RateLimitBudgetReport {
    const WINDOW_MS: number = 5 * MS_PER_MINUTE;
    const windowStart: number = clock.now() - WINDOW_MS;
    this.fundingResponseTimes = [...this.fundingResponseTimes.filter((responseTime: number) => responseTime > windowStart), clock.now()];
    const remainingWeight: number = response.status === 429 ? 0 : 100 - this.fundingResponseTimes.length;
    return { remainingWeight, resetTime: this.fundingResponseTimes[0] + WINDOW_MS };
  }
}

export default new Binance();
