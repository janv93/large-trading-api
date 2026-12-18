import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import { AlpacaResponse, AlpacaSession, LiveLatestPrice, RateLimitBudgetReport } from '@interfaces';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import Base from '../base';
import clock from '@clock';
import database from '../data/database';
import RateLimiter from './rate-limiter';
import {
  calcStartTime,
  createUrl,
  cutOngoingBar,
  getExchangeTimeZone,
  getFinalBars,
  getTimeZoneOffset,
  isBarOutdated,
  timestampsToDateRange,
} from '@utils';

class Alpaca extends Base {
  readonly exchange = Exchange.Alpaca;

  private baseUrls = {
    baseUrlDatav1: 'https://data.alpaca.markets/v1beta1',
    baseUrlDatav2: 'https://api.alpaca.markets/v2',
    baseUrlv2: 'https://data.alpaca.markets/v2',
  };

  private readonly marketDataRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Rate limit reached, waiting'),
  );

  private readonly tradingRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Trading rate limit reached, waiting'),
  );

  private lastFetchTime: Map<string, number> = new Map();
  private sessionsByFeed: Map<AlpacaFeed | undefined, AlpacaSession[]> = new Map();

  public async isInSession(feed?: AlpacaFeed): Promise<boolean> {
    const now: number = clock.now();

    if (!this.sessionsByFeed.get(feed)?.some((session: AlpacaSession) => session.close > now)) {
      this.sessionsByFeed.set(feed, await this.fetchSessions(feed));
    }

    return this.sessionsByFeed.get(feed)!.some((session: AlpacaSession) => session.open <= now && now < session.close);
  }

  public async fetchLatestPrices(
    symbols: string[],
    feed: AlpacaFeed | undefined,
    timeoutMs: number,
  ): Promise<Map<string, LiveLatestPrice>> {
    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
      axios.get(`${this.baseUrls.baseUrlv2}/stocks/trades/latest`, {
        ...this.getRequestOptions(),
        params: { symbols: symbols.join(','), ...(feed ? { feed } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );

    return new Map(
      Object.entries(response.data.trades).map(([symbol, trade]: [string, any]) => [symbol, { price: trade.p, time: Date.parse(trade.t) }]),
    );
  }

  public async fetchBars(
    symbol: string,
    timeframe: Timeframe,
    feed?: AlpacaFeed,
    startTime?: number,
    pageToken?: string,
  ): Promise<AlpacaResponse> {
    const url = `${this.baseUrls.baseUrlv2}/stocks/${symbol}/bars`;

    const query = {
      timeframe: this.mapTimeframe(timeframe),
      limit: 10000,
      adjustment: 'split',
      ...(feed ? { feed } : {}),
    };

    if (startTime) {
      query['start'] = new Date(startTime).toISOString();
    }

    if (pageToken) {
      query['page_token'] = pageToken;
    }

    const finalUrl: string = createUrl(url, query);
    this.log('GET ' + finalUrl);

    const options: AxiosRequestConfig = this.getRequestOptions();
    const requestTime: number = clock.now();
    const res: AxiosResponse = await this.marketDataRateLimiter.send(1, () => axios.get(finalUrl, options));
    if (!res.data?.bars) return { nextPageToken: '', bars: [] };
    const bars = cutOngoingBar(this.mapBars(symbol, timeframe, res.data.bars, feed), requestTime);
    return { nextPageToken: res.data.next_page_token, bars };
  }

  /**
   * initialize database with bars from predefined start date until now
   * allows to cache already requested bars and only request recent bars
   */
  public async initBarsDatabase(symbol: string, timeframe: Timeframe, feed?: AlpacaFeed, fetchLatest?: boolean): Promise<Bar[]> {
    const startTime: number = calcStartTime(timeframe);
    const downloadStartTime: number = clock.now();
    let dbBars: Bar[] = await database.readBars(symbol, timeframe, this.exchange, feed);

    // not in database yet
    if (!dbBars || !dbBars.length) {
      const newBars: Bar[] = await this.getBarsFromStartUntilNow(symbol, startTime, timeframe, feed);

      if (newBars.length) {
        const finalBars: Bar[] = getFinalBars(newBars, downloadStartTime);
        await database.writeBars(finalBars);
        this.log(`${finalBars.length} ${symbol} bars initialized in database`);
      }

      return newBars;
    }

    // already in database
    const lastBarTime: number = dbBars[dbBars.length - 1].times.open;

    const cacheKey = `${symbol}_${timeframe}_${feed ?? 'sip'}`;
    const lastFetch: number | undefined =
      this.lastFetchTime.get(cacheKey) ?? (await database.readBarFetchTime(symbol, timeframe, this.exchange, feed));

    if (fetchLatest || isBarOutdated(timeframe, lastBarTime, lastFetch)) {
      const hasNewStockSplits: boolean = (await this.fetchStockSplitSymbols([symbol], lastBarTime)).length > 0;

      if (hasNewStockSplits) {
        await database.deleteAllBarsWithSymbol(symbol, this.exchange);
        dbBars = [];
      }

      const newStart: number = hasNewStockSplits ? startTime : lastBarTime;
      const newBars: Bar[] = await this.getBarsFromStartUntilNow(symbol, newStart, timeframe, feed);
      if (!hasNewStockSplits) newBars.shift(); // remove first bar, since it's the same as last of dbBars
      const finalBars: Bar[] = getFinalBars(newBars, downloadStartTime);
      this.log(`${finalBars.length} new ${symbol} bars added to database`);
      this.lastFetchTime.set(cacheKey, clock.now());
      await database.updateBarFetchTime(symbol, timeframe, this.exchange, feed);
      await database.writeBars(finalBars);
      const mergedBars: Bar[] = dbBars.concat(newBars);
      return mergedBars;
    } else {
      this.log(`${symbol} already up to date`);
      return dbBars;
    }
  }

  public async fetchSymbols(): Promise<string[]> {
    const url = `${this.baseUrls.baseUrlDatav2}/assets`;
    const params = { status: 'active', asset_class: 'us_equity' };
    this.log('GET ' + createUrl(url, params));
    const response: AxiosResponse = await this.tradingRateLimiter.send(1, () => axios.get(url, { ...this.getRequestOptions(), params }));
    return response.data.map((asset: any) => asset.symbol).sort();
  }

  // get {top} most active stocks by volume
  public async getMostActiveStocks(top: number): Promise<string[]> {
    this.log(`Get ${top} most active stocks`);
    const dbSymbols: string[] | null = await database.readAlpacaSymbolsIfUpToDate();
    if (dbSymbols && dbSymbols.length >= top) return dbSymbols.slice(0, top);
    const url = `${this.baseUrls.baseUrlDatav1}/screener/stocks/most-actives`;
    const query = { top };
    const finalUrl: string = createUrl(url, query);
    const options: AxiosRequestConfig = this.getRequestOptions();
    const res: AxiosResponse = await this.marketDataRateLimiter.send(1, () => axios.get(finalUrl, options));
    const mostActiveSymbols: string[] = res.data.most_actives.map((m) => m.symbol);
    await database.updateAlpacaSymbols(mostActiveSymbols);
    return mostActiveSymbols;
  }

  // 1-time cleanup of database, deletes all bars of symbols that had stock splits so that future bars use the same price multiplier as past bars
  public async deleteStockSplitSymbols(): Promise<void> {
    const hadStockSplitCleanup: boolean = await database.readHadStockSplitCleanup();
    if (hadStockSplitCleanup) return;
    this.log(`Delete all database symbols with stock splits`);
    const allSymbols: string[] = await database.readAllUniqueSymbols();
    const stockSymbols: string[] = allSymbols.filter((symbol: string) => !symbol.includes('USDT') && !symbol.includes('BUSD'));
    const stockSplitSymbols: string[] = await this.fetchStockSplitSymbols(stockSymbols);

    if (stockSplitSymbols) {
      await Promise.all(stockSplitSymbols.map((symbol: string) => database.deleteAllBarsWithSymbol(symbol, this.exchange)));
      await database.updateHadStockSplitCleanup();
    }
  }

  /**
   * get bars from startTime until now
   */
  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bar[]> {
    const bars: Bar[] = [];
    let pageToken: string | undefined;

    while (true) {
      const res = await this.fetchBars(symbol, timeframe, feed, startTime, pageToken);
      bars.push(...res.bars);
      pageToken = res.nextPageToken;

      if (!pageToken) {
        break;
      }
    }

    const dateRange = timestampsToDateRange(bars[0]?.times.open, bars[bars.length - 1]?.times.open);
    this.log(`${bars.length} ${symbol} bars received - ${dateRange}`);

    bars.sort((a, b) => a.times.open - b.times.open);
    return bars;
  }

  // Alpaca has no funding rates yet
  public async getFundingRate(): Promise<number> {
    return 0;
  }

  // return all of the {symbols} that had a stock split
  private async fetchStockSplitSymbols(symbols: string[], startTime?: number): Promise<string[]> {
    this.log(`Get stock splits for ${symbols}`);
    const url = `${this.baseUrls.baseUrlDatav1}/corporate-actions`;
    const start: string = startTime ? new Date(startTime).toISOString().split('T')[0] : '2000-01-01';

    const query = {
      symbols: symbols.join(','),
      start,
      types: 'forward_split,reverse_split',
      limit: 1000,
    };

    const finalUrl: string = createUrl(url, query);
    const options: AxiosRequestConfig = this.getRequestOptions();
    const res: AxiosResponse = await this.marketDataRateLimiter.send(1, () => axios.get(finalUrl, options));
    const allSplits: any[] = [...(res.data.corporate_actions.forward_splits || []), ...(res.data.corporate_actions.reverse_splits || [])];
    const symbolsWithSplits: string[] = allSplits.map((split) => split.symbol);
    const uniqueSymbolsWithSplits: string[] = Array.from(new Set(symbolsWithSplits));

    if (uniqueSymbolsWithSplits.length) {
      this.log(`Found stock splits for ${uniqueSymbolsWithSplits}`);
    } else {
      this.log(`No stock splits for ${symbols}`);
    }

    return uniqueSymbolsWithSplits;
  }

  private getRequestOptions(): AxiosRequestConfig {
    return {
      headers: {
        'APCA-API-KEY-ID': process.env.alpaca_api_key,
        'APCA-API-SECRET-KEY': process.env.alpaca_api_secret,
      },
    };
  }

  private async fetchSessions(feed?: AlpacaFeed): Promise<AlpacaSession[]> {
    const params = {
      start: this.getNewYorkDate(clock.now()),
      end: this.getNewYorkDate(clock.now() + 14 * 24 * 60 * 60 * 1000),
    };

    const url = `${this.baseUrls.baseUrlDatav2}/calendar`;
    this.log('GET ' + createUrl(url, params));
    const response: AxiosResponse = await this.tradingRateLimiter.send(1, () => axios.get(url, { ...this.getRequestOptions(), params }));

    return response.data.map((tradingDay: any) => (feed === AlpacaFeed.Iex ? this.getIexSession(tradingDay) : this.getSession(tradingDay)));
  }

  private getSession(tradingDay: any): AlpacaSession {
    return {
      open: this.getNewYorkTimeAsUtc(tradingDay.date, tradingDay.session_open),
      close: this.getNewYorkTimeAsUtc(tradingDay.date, tradingDay.session_close),
    };
  }

  private getIexSession(tradingDay: any): AlpacaSession {
    const preMarketOpen = '08:00';
    const postMarketDuration: number = 60 * 60 * 1000;

    return {
      open: this.getNewYorkTimeAsUtc(tradingDay.date, preMarketOpen),
      close: this.getNewYorkTimeAsUtc(tradingDay.date, tradingDay.close) + postMarketDuration,
    };
  }

  private getNewYorkDate(time: number): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: getExchangeTimeZone(this.exchange) }).format(time);
  }

  private getNewYorkTimeAsUtc(date: string, time: string): number {
    const localTime: number = Date.parse(`${date}T${time.slice(0, 2)}:${time.slice(-2)}:00Z`);
    return localTime - getTimeZoneOffset(Date.parse(`${date}T12:00:00Z`), getExchangeTimeZone(this.exchange));
  }

  private mapBars(symbol: string, timeframe: Timeframe, bars: any, feed?: AlpacaFeed): Bar[] {
    return bars.map((k) => {
      return {
        symbol,
        exchange: this.exchange,
        ...(feed ? { feed } : {}),
        timeframe,
        times: {
          open: new Date(k.t).getTime(),
        },
        prices: {
          open: k.o,
          high: k.h,
          low: k.l,
          close: k.c,
        },
        volume: k.v,
        numberOfTrades: k.n,
        fundingRate: 0,
        backtest: { signals: [] },
      };
    });
  }

  private mapTimeframe(timeframe: Timeframe): string {
    const amount = timeframe.replace(/\D/g, '');
    const unit = timeframe.replace(/[0-9]/g, '');

    switch (unit) {
      case 'm':
        return amount + 'Min';
      case 'h':
        return amount + 'Hour';
      case 'd':
        return amount + 'Day';
      case 'w':
        return amount + 'Week';
      case 'M':
        return amount + 'Month';
      default:
        throw `Invalid timeframe ${timeframe}`;
    }
  }

  private getBudgetReport(response: AxiosResponse): RateLimitBudgetReport | undefined {
    if (response.status === 429) return { remainingWeight: 0, resetTime: clock.now() + 60_000 };
    const remainingWeight: string | undefined = response.headers['x-ratelimit-remaining'];
    if (remainingWeight === undefined) return undefined;
    const serverTime: number = Date.parse(response.headers.date);
    const serverResetTime: number = Number(response.headers['x-ratelimit-reset']) * 1000;
    return { remainingWeight: Number(remainingWeight), resetTime: clock.now() + serverResetTime - serverTime };
  }
}

export default new Alpaca();
