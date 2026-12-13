import {
  Bar,
  calcStartTime,
  createUrl,
  cutOngoingBar,
  Exchange,
  FundingPayment,
  isBarOutdated,
  LiveLatestPrice,
  RateLimitBudgetReport,
  Timeframe,
  timestampsToDateRange,
} from '@shared';
import axios, { AxiosResponse } from 'axios';
import crypto from 'crypto';
import database from '../data/database';
import FuturesExchange from './futures-exchange';
import RateLimiter from './rate-limiter';

class Binance extends FuturesExchange {
  readonly exchange = Exchange.Binance;
  private readonly usdPairs: string[] = ['USDT', 'BUSD', 'USDC'];
  private readonly barsPerRequest = 1000;
  private rateLimiter?: Promise<RateLimiter>;
  private fundingResponseTimes: number[] = [];

  /** funding requests have their own limit, which Binance reports neither in its responses nor in its exchange info, so the limit from its docs is counted locally */
  private readonly fundingRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getFundingBudgetReport(response),
    () => this.logWarn('Funding rate limit reached, waiting'),
  );

  public async fetchLatestPrices(timeoutMs: number): Promise<Map<string, LiveLatestPrice>> {
    const rateLimiter: RateLimiter = await this.getRateLimiter();

    const response: AxiosResponse = await rateLimiter.send(2, () =>
      axios.get('https://fapi.binance.com/fapi/v2/ticker/price', { signal: AbortSignal.timeout(timeoutMs) }),
    );

    return new Map(response.data.map((ticker: any) => [ticker.symbol, { price: Number(ticker.price), time: ticker.time }]));
  }

  public async fetchBars(symbol: string, timeframe: Timeframe, endTime?: number, startTime?: number): Promise<Bar[]> {
    const baseUrl = 'https://fapi.binance.com/fapi/v1/klines';

    const query = {
      limit: this.barsPerRequest,
      interval: timeframe ? timeframe : Timeframe._1Minute,
      symbol: symbol,
    };

    if (endTime && endTime > 0) {
      query['endTime'] = endTime;
    }

    if (startTime && startTime > 0) {
      query['startTime'] = startTime;
    }

    const barUrl = createUrl(baseUrl, query);
    this.log('GET ' + barUrl);

    const rateLimiter: RateLimiter = await this.getRateLimiter();
    const response: AxiosResponse = await rateLimiter.send(5, () => axios.get(barUrl));
    const result: Bar[] = cutOngoingBar(this.mapBars(symbol, timeframe, response.data));
    return result;
  }

  /**
   * get startTime to now timeframes
   */
  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe): Promise<Bar[]> {
    const bars: Bar[] = [];
    let nextStart = startTime;

    while (true) {
      const newBars: Bar[] = await this.fetchBars(symbol, timeframe, undefined, nextStart);
      bars.push(...newBars);
      if (newBars.length < this.barsPerRequest) break;
      nextStart = newBars.at(-1)!.times.open + 1;
    }

    if (bars.length === 0) {
      return [];
    }

    const dateRange = timestampsToDateRange(bars[0].times.open, bars[bars.length - 1].times.open);
    this.log(`${bars.length} ${symbol} bars received - ${dateRange}`);

    bars.sort((a, b) => a.times.open - b.times.open);
    const completedBars: Bar[] = cutOngoingBar(bars);
    await this.addFundingRates(completedBars);
    return completedBars;
  }

  /**
   * initialize database with bars from predefined start date until now
   * allows to cache already requested bars and only request recent bars
   */
  public async initBarsDatabase(symbol: string, timeframe: Timeframe, fetchLatest?: boolean): Promise<Bar[]> {
    const startTime: number = calcStartTime(timeframe);
    const dbBars: Bar[] = await database.readBars(symbol, timeframe, this.exchange);

    // not in database yet
    if (!dbBars || !dbBars.length) {
      const newBars: Bar[] = await this.getBarsFromStartUntilNow(symbol, startTime, timeframe);

      if (newBars.length) {
        await database.writeBars(newBars);
        this.log(`${newBars.length} ${symbol} bars initialized in database`);
      }

      return newBars;
    }

    // already in database
    const newStart: number = dbBars[dbBars.length - 1].times.open;

    if (fetchLatest || isBarOutdated(timeframe, newStart)) {
      const newBars: Bar[] = await this.getBarsFromStartUntilNow(symbol, newStart, timeframe);
      newBars.shift(); // remove first bar, since it's the same as last of dbBars
      this.log(`${newBars.length} new ${symbol} bars added to database`);
      await database.writeBars(newBars);
      await this.addFundingRates(dbBars);
      const mergedBars: Bar[] = dbBars.concat(newBars);
      return mergedBars;
    } else {
      this.log(`${symbol} already up to date`);
      await this.addFundingRates(dbBars);
      return dbBars;
    }
  }

  public sendLeverage(symbol: string, leverage: number): Promise<any> {
    const now = Date.now();

    const query = {
      symbol: symbol + 'USDT',
      leverage: leverage,
      timestamp: now,
    };

    const hmac = this.createHmac(query);

    const options = {
      headers: {
        'X-MBX-APIKEY': process.env.binance_api_key,
      },
    };

    const url = createUrl('https://fapi.binance.com/fapi/v1/leverage', { ...query, signature: hmac });
    return axios.post(url, null, options);
  }

  public async short(symbol: string, quantity: number): Promise<void> {
    try {
      await this.sendOrder(symbol, 'SELL', quantity);
      this.log('SHORT position opened');
    } catch (err) {
      this.handleError(err, symbol);
      throw err;
    }
  }

  public async long(symbol: string, quantity: number): Promise<void> {
    try {
      await this.sendOrder(symbol, 'BUY', quantity);
      this.log('LONG position opened');
    } catch (err) {
      this.handleError(err, symbol);
      throw err;
    }
  }

  public sendOrder(symbol: string, side: string, quantity: number): Promise<any> {
    const now: number = Date.now();

    const queryObj = {
      symbol: symbol + 'USDT',
      timestamp: now,
      side: side,
      type: 'MARKET',
      quantity: quantity,
    };

    const hmac: string = this.createHmac(createUrl('', queryObj));

    const url: string = createUrl('https://fapi.binance.com/fapi/v1/order', {
      ...queryObj,
      signature: hmac,
    });

    const options = {
      headers: {
        'X-MBX-APIKEY': process.env.binance_api_key,
      },
    };

    return axios.post(url, null, options);
  }

  public async getPairs(): Promise<string[]> {
    this.log(`Get binance usd pairs`);
    const dbSymbols: string[] | null = await database.readBinanceSymbolsIfUpToDate();
    if (dbSymbols) return dbSymbols;
    const rateLimiter: RateLimiter = await this.getRateLimiter();
    const res: AxiosResponse = await rateLimiter.send(1, () => axios.get('https://fapi.binance.com/fapi/v1/exchangeInfo'));

    const symbols: string[] = res.data.symbols
      .filter((s) => s.contractType === 'PERPETUAL' && s.status === 'TRADING' && this.usdPairs.includes(s.quoteAsset))
      .map((s) => s.symbol)
      .sort();

    await database.updateBinanceSymbols(symbols);
    return symbols;
  }

  // 'btc' to e.g. 'BTCUSDT' or 'BTCBUSD'
  public symbolsToPairs(symbols: string[], pairList: string[]): Array<string | undefined> {
    return symbols.map((s) => this.symbolToPair(s, pairList));
  }

  public symbolToPair(symbol: string, pairList: string[]): string | undefined {
    return this.usdPairs.map((coin) => symbol.toUpperCase() + coin).find((pair) => pairList.includes(pair));
  }

  protected async fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const fundingPayments: FundingPayment[] = [];
    let nextStartTime: number = startTime;

    while (true) {
      const response: AxiosResponse = await this.fundingRateLimiter.send(1, () =>
        axios.get('https://fapi.binance.com/fapi/v1/fundingRate', { params: { symbol, startTime: nextStartTime, endTime, limit: 1000 } }),
      );

      fundingPayments.push(...response.data.map((entry: any) => ({ time: entry.fundingTime, rate: Number(entry.fundingRate) })));
      if (response.data.length < 1000) return fundingPayments;
      nextStartTime = response.data.at(-1).fundingTime + 1;
    }
  }

  private createHmac(query): string {
    return crypto
      .createHmac('sha256', process.env.binance_api_key_secret as any)
      .update(query)
      .digest('hex');
  }

  private mapBars(symbol: string, timeframe: Timeframe, bars: any): Bar[] {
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
        numberOfTrades: k[8],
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
    const windowMs: number = rateLimit.intervalNum * { SECOND: 1000, MINUTE: 60_000, DAY: 86_400_000 }[rateLimit.interval];
    const usedWeightHeader = `x-mbx-used-weight-${rateLimit.intervalNum}${rateLimit.interval[0].toLowerCase()}`;

    return new RateLimiter(
      (response: AxiosResponse) => this.getBudgetReport(response, rateLimit.limit, windowMs, usedWeightHeader),
      () => this.logWarn('Rate limit reached, waiting'),
    );
  }

  private async getRateLimit(): Promise<any> {
    const storedRateLimit: any = await database.readBinanceRateLimit();
    const oneDayAgo: Date = new Date(Date.now() - 24 * 60 * 60 * 1000);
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
    const exchangeInfo: AxiosResponse = await axios.get('https://fapi.binance.com/fapi/v1/exchangeInfo');
    return exchangeInfo.data.rateLimits.find((rateLimit: any) => rateLimit.rateLimitType === 'REQUEST_WEIGHT');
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
    return { remainingWeight: limit - Number(usedWeight), resetTime: Date.now() + windowMs - (serverTime % windowMs) };
  }

  private getFundingBudgetReport(response: AxiosResponse): RateLimitBudgetReport {
    const windowMs: number = 5 * 60_000;
    const windowStart: number = Date.now() - windowMs;
    this.fundingResponseTimes = [...this.fundingResponseTimes.filter((responseTime: number) => responseTime > windowStart), Date.now()];
    const remainingWeight: number = response.status === 429 ? 0 : 100 - this.fundingResponseTimes.length;
    return { remainingWeight, resetTime: this.fundingResponseTimes[0] + windowMs };
  }
}

export default new Binance();
