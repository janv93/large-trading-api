import {
  AlpacaFeed,
  AlpacaResponse,
  AlpacaSession,
  Bar,
  calcStartTime,
  createUrl,
  cutOngoingBar,
  Exchange,
  isBarOutdated,
  LiveLatestPrice,
  sleep,
  Timeframe,
  timestampsToDateRange,
} from '@shared';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import Base from '../base';
import database from '../data/database';

class Alpaca extends Base {
  readonly exchange = Exchange.Alpaca;

  private baseUrls = {
    baseUrlDatav1: 'https://data.alpaca.markets/v1beta1',
    baseUrlDatav2: 'https://api.alpaca.markets/v2',
    baseUrlv2: 'https://data.alpaca.markets/v2',
  };

  private rateLimitPerMinute = 190;
  private recentRequestTimes: number[] = [];
  private lastFetchTime: Map<string, number> = new Map();
  private sessionsByFeed: Map<AlpacaFeed | undefined, AlpacaSession[]> = new Map();
  private readonly newYorkTimeZone = 'America/New_York';

  public async isInSession(feed?: AlpacaFeed): Promise<boolean> {
    const now: number = Date.now();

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
    await this.waitIfRateLimitReached();

    const response: AxiosResponse = await axios.get(`${this.baseUrls.baseUrlv2}/stocks/trades/latest`, {
      ...this.getRequestOptions(),
      params: { symbols: symbols.join(','), ...(feed ? { feed } : {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });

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

    try {
      await this.waitIfRateLimitReached();
      const options: AxiosRequestConfig = this.getRequestOptions();
      const res: AxiosResponse = await axios.get(finalUrl, options);
      if (!res.data?.bars) return { nextPageToken: '', bars: [] };
      const bars = cutOngoingBar(this.mapBars(symbol, timeframe, res.data.bars, feed));
      return { nextPageToken: res.data.next_page_token, bars };
    } catch (err) {
      this.handleError(err, symbol);
      return { nextPageToken: '', bars: [] };
    }
  }

  /**
   * initialize database with bars from predefined start date until now
   * allows to cache already requested bars and only request recent bars
   */
  public async initBarsDatabase(symbol: string, timeframe: Timeframe, feed?: AlpacaFeed, fetchLatest?: boolean): Promise<Bar[]> {
    const startTime: number = calcStartTime(timeframe);
    let dbBars: Bar[] = await database.readBars(symbol, timeframe, this.exchange, feed);

    // not in database yet
    if (!dbBars || !dbBars.length) {
      const newBars: Bar[] = await this.getBarsFromStartUntilNow(symbol, startTime, timeframe, feed);

      if (newBars.length) {
        await database.writeBars(newBars);
        this.log(`${newBars.length} ${symbol} bars initialized in database`);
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
      newBars.shift(); // remove first bar, since it's the same as last of dbBars
      this.log(`${newBars.length} new ${symbol} bars added to database`);
      this.lastFetchTime.set(cacheKey, Date.now());
      await database.updateBarFetchTime(symbol, timeframe, this.exchange, feed);
      await database.writeBars(newBars);
      const mergedBars: Bar[] = dbBars.concat(newBars);
      return mergedBars;
    } else {
      this.log(`${symbol} already up to date`);
      return dbBars;
    }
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
    const res: AxiosResponse = await axios.get(finalUrl, options);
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
    const res: AxiosResponse = await axios.get(finalUrl, options);
    const allSplits: any[] = [...(res.data.corporate_actions.forward_splits || []), ...(res.data.corporate_actions.reverse_splits || [])];
    const symbolsWithSplits: string[] = allSplits.map((split) => split.symbol);
    const uniqueSymbolsWithSplits: string[] = Array.from(new Set(symbolsWithSplits));
    if (uniqueSymbolsWithSplits.length) this.log(`Found stock splits for ${uniqueSymbolsWithSplits}`);
    else this.log(`No stock splits for ${symbols}`);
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
      start: this.getNewYorkDate(Date.now()),
      end: this.getNewYorkDate(Date.now() + 14 * 24 * 60 * 60 * 1000),
    };

    await this.waitIfRateLimitReached();
    const response: AxiosResponse = await axios.get(`${this.baseUrls.baseUrlDatav2}/calendar`, { ...this.getRequestOptions(), params });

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
    return new Intl.DateTimeFormat('en-CA', { timeZone: this.newYorkTimeZone }).format(time);
  }

  private getNewYorkTimeAsUtc(date: string, time: string): number {
    return Date.parse(`${date}T${time.slice(0, 2)}:${time.slice(-2)}:00${this.getNewYorkOffset(date)}`);
  }

  private getNewYorkOffset(date: string): string {
    const timeZoneName: string = new Intl.DateTimeFormat('en-US', { timeZone: this.newYorkTimeZone, timeZoneName: 'longOffset' })
      .formatToParts(Date.parse(`${date}T12:00:00Z`))
      .find((part: Intl.DateTimeFormatPart) => part.type === 'timeZoneName')!.value;

    return timeZoneName.replace('GMT', '');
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
      default:
        throw `Invalid timeframe ${timeframe}`;
    }
  }

  private async waitIfRateLimitReached(): Promise<void> {
    const requestTime: number = this.getNextRequestTime();
    this.recentRequestTimes = [...this.recentRequestTimes, requestTime].slice(-this.rateLimitPerMinute);

    if (requestTime > Date.now()) {
      this.log('Rate limit reached, waiting');
      await sleep(requestTime - Date.now());
    }
  }

  private getNextRequestTime(): number {
    if (this.recentRequestTimes.length < this.rateLimitPerMinute) return Date.now();
    return Math.max(Date.now(), this.recentRequestTimes[0] + 60_000);
  }
}

export default new Alpaca();
