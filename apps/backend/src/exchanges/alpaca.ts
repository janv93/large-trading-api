import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import { AlpacaBarPage, AlpacaSession, LivePriceTick, RateLimitBudgetReport } from '@interfaces';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import clock from '@clock';
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, MS_PER_SECOND } from '@constants';
import database from '../data/database';
import BaseExchange from './base-exchange';
import RateLimiter from './rate-limiter';
import { getExchangeTimeZone, getTimeZoneOffset } from '@utils';

class Alpaca extends BaseExchange {
  readonly exchange = Exchange.Alpaca;

  private readonly BASE_URLS = {
    marketDataV1: 'https://data.alpaca.markets/v1beta1',
    marketDataV2: 'https://data.alpaca.markets/v2',
    tradingV2: 'https://api.alpaca.markets/v2',
  };

  private readonly marketDataRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Rate limit reached, waiting'),
  );

  private readonly tradingRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Trading rate limit reached, waiting'),
  );

  private lastFetchTimes: Map<string, number> = new Map();
  private sessionsByFeed: Map<AlpacaFeed | undefined, AlpacaSession[]> = new Map();

  public async isInSession(feed?: AlpacaFeed): Promise<boolean> {
    const now: number = clock.now();

    if (!this.sessionsByFeed.get(feed)?.some((session: AlpacaSession) => session.close > now)) {
      this.sessionsByFeed.set(feed, await this.fetchSessions(feed));
    }

    return this.sessionsByFeed.get(feed)!.some((session: AlpacaSession) => session.open <= now && now < session.close);
  }

  public async fetchPriceTicks(symbols: string[], feed: AlpacaFeed | undefined, timeoutMs: number): Promise<Map<string, LivePriceTick>> {
    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
      axios.get(`${this.BASE_URLS.marketDataV2}/stocks/trades/latest`, {
        ...this.getRequestOptions(),
        params: { symbols: symbols.join(','), ...(feed ? { feed } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );

    return new Map(
      Object.entries(response.data.trades).map(([symbol, trade]: [string, any]) => [symbol, { price: trade.p, time: Date.parse(trade.t) }]),
    );
  }

  /**
   * initialize database with bars from predefined start date until now
   * allows to cache already requested bars and only request recent bars
   */
  public async getBars(symbol: string, timeframe: Timeframe, feed?: AlpacaFeed, fetchLatest?: boolean): Promise<Bar[]> {
    const storedBars: Bar[] = await database.readBars(symbol, timeframe, this.exchange, feed);

    if (!storedBars.length) {
      const downloadStartTime: number = clock.now();
      const missingBars: Bar[] = await this.fetchMissingBars(symbol, timeframe, storedBars, feed);
      await this.writeFinalBars(symbol, missingBars, downloadStartTime);
      return missingBars;
    }

    const lastStoredOpenTime: number = storedBars.at(-1)!.times.open;

    const cacheKey = `${symbol}_${timeframe}_${feed ?? 'sip'}`;
    const lastFetchTime: number | undefined =
      this.lastFetchTimes.get(cacheKey) ?? (await database.readBarFetchTime(symbol, timeframe, this.exchange, feed));

    if (fetchLatest || this.isBarOutdated(timeframe, lastStoredOpenTime, lastFetchTime)) {
      const hasNewStockSplits: boolean = (await this.fetchStockSplitSymbols([symbol], lastStoredOpenTime)).length > 0;
      if (hasNewStockSplits) await database.deleteAllBarsWithSymbol(symbol, this.exchange);
      const remainingStoredBars: Bar[] = hasNewStockSplits ? [] : storedBars;
      const downloadStartTime: number = clock.now();
      const missingBars: Bar[] = await this.fetchMissingBars(symbol, timeframe, remainingStoredBars, feed);
      await this.writeFinalBars(symbol, missingBars, downloadStartTime);
      this.lastFetchTimes.set(cacheKey, clock.now());
      await database.updateBarFetchTime(symbol, timeframe, this.exchange, feed);
      return remainingStoredBars.concat(missingBars);
    } else {
      this.log(`${symbol} already up to date`);
      return storedBars;
    }
  }

  public async fetchSymbols(): Promise<string[]> {
    const URL = `${this.BASE_URLS.tradingV2}/assets`;
    const QUERY_PARAMS = { status: 'active', asset_class: 'us_equity' };
    this.log('GET ' + this.createUrl(URL, QUERY_PARAMS));
    const response: AxiosResponse = await this.tradingRateLimiter.send(1, () =>
      axios.get(URL, { ...this.getRequestOptions(), params: QUERY_PARAMS }),
    );
    return response.data.map((asset: any) => asset.symbol).sort();
  }

  // get {stockCount} most active stocks by volume
  public async getMostActiveStocks(stockCount: number): Promise<string[]> {
    this.log(`Get ${stockCount} most active stocks`);
    const storedSymbols: string[] | null = await database.readAlpacaSymbolsIfUpToDate();
    if (storedSymbols && storedSymbols.length >= stockCount) return storedSymbols.slice(0, stockCount);
    const mostActiveSymbols: string[] = await this.fetchMostActiveSymbols(stockCount);
    await database.updateAlpacaSymbols(mostActiveSymbols);
    return mostActiveSymbols;
  }

  public async runMigrations(): Promise<void> {
    await this.deleteStockSplitSymbols();
  }

  /**
   * fetch bars from startTime until now
   */
  public async fetchBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe, feed?: AlpacaFeed): Promise<Bar[]> {
    const bars: Bar[] = [];
    let pageToken: string | undefined;

    do {
      const page: AlpacaBarPage = await this.fetchBars(symbol, timeframe, startTime, feed, pageToken);
      bars.push(...page.bars);
      pageToken = page.nextPageToken;
    } while (pageToken);

    if (!bars.length) return [];
    bars.sort((a, b) => a.times.open - b.times.open);
    this.logReceivedBars(symbol, bars);
    return bars;
  }

  // Alpaca has no funding rates yet
  public async getFundingRate(): Promise<number> {
    return 0;
  }

  private async fetchBars(
    symbol: string,
    timeframe: Timeframe,
    startTime: number,
    feed?: AlpacaFeed,
    pageToken?: string,
  ): Promise<AlpacaBarPage> {
    const url = `${this.BASE_URLS.marketDataV2}/stocks/${symbol}/bars`;

    const queryParams = {
      timeframe: this.mapTimeframe(timeframe),
      limit: 10000,
      adjustment: 'split',
      ...(feed ? { feed } : {}),
      start: new Date(startTime).toISOString(),
      ...(pageToken ? { page_token: pageToken } : {}),
    };

    this.log('GET ' + this.createUrl(url, queryParams));
    const requestTime: number = clock.now();
    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
      axios.get(url, { ...this.getRequestOptions(), params: queryParams }),
    );
    if (!response.data?.bars) return { nextPageToken: '', bars: [] };
    const bars: Bar[] = this.cutOngoingBar(this.mapBars(symbol, timeframe, response.data.bars, feed), requestTime);
    return { nextPageToken: response.data.next_page_token, bars };
  }

  private async fetchMostActiveSymbols(stockCount: number): Promise<string[]> {
    const URL = `${this.BASE_URLS.marketDataV1}/screener/stocks/most-actives`;
    const queryParams = { top: stockCount };
    this.log('GET ' + this.createUrl(URL, queryParams));
    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
      axios.get(URL, { ...this.getRequestOptions(), params: queryParams }),
    );
    return response.data.most_actives.map((stock: any) => stock.symbol);
  }

  // return all of the {symbols} that had a stock split
  // 1-time cleanup of database, deletes all bars of symbols that had stock splits so that future bars use the same price multiplier as past bars
  private async deleteStockSplitSymbols(): Promise<void> {
    const hadStockSplitCleanup: boolean = await database.readHadStockSplitCleanup();
    if (hadStockSplitCleanup) return;
    this.log(`Delete all database symbols with stock splits`);
    const stockSymbols: string[] = await database.readSymbolsWithBars(this.exchange);

    if (stockSymbols.length) {
      const stockSplitSymbols: string[] = await this.fetchStockSplitSymbols(stockSymbols);
      await Promise.all(stockSplitSymbols.map((symbol: string) => database.deleteAllBarsWithSymbol(symbol, this.exchange)));
    }

    await database.updateHadStockSplitCleanup();
  }

  private async fetchStockSplitSymbols(symbols: string[], startTime?: number): Promise<string[]> {
    this.log(`Get stock splits for ${symbols}`);
    const URL = `${this.BASE_URLS.marketDataV1}/corporate-actions`;
    const startDate: string = startTime ? new Date(startTime).toISOString().split('T')[0] : '2000-01-01';

    const queryParams = {
      symbols: symbols.join(','),
      start: startDate,
      types: 'forward_split,reverse_split',
      limit: 1000,
    };

    this.log('GET ' + this.createUrl(URL, queryParams));
    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
      axios.get(URL, { ...this.getRequestOptions(), params: queryParams }),
    );
    const corporateActions: any = response.data.corporate_actions;
    const allSplits: any[] = [...(corporateActions.forward_splits || []), ...(corporateActions.reverse_splits || [])];
    const symbolsWithSplits: string[] = allSplits.map((split: any) => split.symbol);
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
    const queryParams = {
      start: this.getNewYorkDate(clock.now()),
      end: this.getNewYorkDate(clock.now() + 14 * MS_PER_DAY),
    };

    const URL = `${this.BASE_URLS.tradingV2}/calendar`;
    this.log('GET ' + this.createUrl(URL, queryParams));
    const response: AxiosResponse = await this.tradingRateLimiter.send(1, () =>
      axios.get(URL, { ...this.getRequestOptions(), params: queryParams }),
    );

    return response.data.map((tradingDay: any) => (feed === AlpacaFeed.Iex ? this.getIexSession(tradingDay) : this.getSession(tradingDay)));
  }

  private getSession(tradingDay: any): AlpacaSession {
    return {
      open: this.getNewYorkTimeAsUtc(tradingDay.date, tradingDay.session_open),
      close: this.getNewYorkTimeAsUtc(tradingDay.date, tradingDay.session_close),
    };
  }

  private getIexSession(tradingDay: any): AlpacaSession {
    const PRE_MARKET_OPEN = '08:00';
    const POST_MARKET_DURATION: number = MS_PER_HOUR;

    return {
      open: this.getNewYorkTimeAsUtc(tradingDay.date, PRE_MARKET_OPEN),
      close: this.getNewYorkTimeAsUtc(tradingDay.date, tradingDay.close) + POST_MARKET_DURATION,
    };
  }

  private getNewYorkDate(time: number): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: getExchangeTimeZone(this.exchange) }).format(time);
  }

  private getNewYorkTimeAsUtc(date: string, time: string): number {
    const localTime: number = Date.parse(`${date}T${time.slice(0, 2)}:${time.slice(-2)}:00Z`);
    return localTime - getTimeZoneOffset(Date.parse(`${date}T12:00:00Z`), getExchangeTimeZone(this.exchange));
  }

  private mapBars(symbol: string, timeframe: Timeframe, alpacaBars: any[], feed?: AlpacaFeed): Bar[] {
    return alpacaBars.map((alpacaBar: any) => {
      return {
        symbol,
        exchange: this.exchange,
        ...(feed ? { feed } : {}),
        timeframe,
        times: {
          open: new Date(alpacaBar.t).getTime(),
        },
        prices: {
          open: alpacaBar.o,
          high: alpacaBar.h,
          low: alpacaBar.l,
          close: alpacaBar.c,
        },
        volume: alpacaBar.v,
        numberOfTrades: alpacaBar.n,
        fundingRate: 0,
        backtest: { signals: [] },
      };
    });
  }

  private mapTimeframe(timeframe: Timeframe): string {
    const amount: string = timeframe.replace(/\D/g, '');
    const unit: string = timeframe.replace(/[0-9]/g, '');
    const ALPACA_UNITS: Record<string, string> = { m: 'Min', h: 'Hour', d: 'Day', w: 'Week', M: 'Month' };
    return amount + ALPACA_UNITS[unit];
  }

  private getBudgetReport(response: AxiosResponse): RateLimitBudgetReport | undefined {
    if (response.status === 429) return { remainingWeight: 0, resetTime: clock.now() + MS_PER_MINUTE };
    const remainingWeight: string | undefined = response.headers['x-ratelimit-remaining'];
    if (remainingWeight === undefined) return undefined;
    const serverTime: number = Date.parse(response.headers.date);
    const serverResetTime: number = Number(response.headers['x-ratelimit-reset']) * MS_PER_SECOND;
    return { remainingWeight: Number(remainingWeight), resetTime: clock.now() + serverResetTime - serverTime };
  }
}

export default new Alpaca();
