import { AlpacaFeed, BarPrices, Bars, Exchange, Timeframe } from '@shared';
import { AlpacaSession, AlpacaStockSplit, LivePriceTick, RateLimitBudgetReport, TimeRange } from '@interfaces';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import { clock, timeframeToMilliseconds } from '@utils';
import { MS_PER_DAY, MS_PER_MINUTE, MS_PER_SECOND } from '@constants';
import database from '../data/database';
import BaseExchange from './base-exchange';
import RateLimiter from './rate-limiter';

class Alpaca extends BaseExchange {
  readonly exchange = Exchange.Alpaca;

  private readonly BASE_URLS = {
    marketDataV1: 'https://data.alpaca.markets/v1beta1',
    marketDataV2: 'https://data.alpaca.markets/v2',
    tradingV2: 'https://api.alpaca.markets/v2',
    tradingV3: 'https://api.alpaca.markets/v3',
  };

  private readonly marketDataRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Rate limit reached, waiting'),
  );

  private readonly tradingRateLimiter = new RateLimiter(
    (response: AxiosResponse) => this.getBudgetReport(response),
    () => this.logWarn('Trading rate limit reached, waiting'),
  );

  private readonly BARS_PER_REQUEST = 10_000;
  private readonly LATE_STOCK_SPLIT_LOOKBACK_MS = 30 * MS_PER_DAY;
  private readonly sessionsByFeed = new Map<AlpacaFeed, AlpacaSession[]>();

  public hasCredentials(): boolean {
    return Boolean(process.env.alpaca_api_key?.trim() && process.env.alpaca_api_secret?.trim());
  }

  public async init(): Promise<void> {
    this.sessionsByFeed.set(AlpacaFeed.Sip, await this.fetchSessions('NASDAQ'));
    this.sessionsByFeed.set(AlpacaFeed.Iex, await this.fetchSessions('IEX'));
  }

  public isInSession(feed: AlpacaFeed): boolean {
    const now: number = clock.now();
    const sessions = this.sessionsByFeed.get(feed)!;
    return sessions.some((session: AlpacaSession) => session.open <= now && now < session.close);
  }

  public wasMarketOpenDuring(startTime: number, endTime: number, feed: AlpacaFeed): boolean {
    const sessions = this.sessionsByFeed.get(feed)!;
    return sessions.some((session: AlpacaSession) => session.open < endTime && startTime < session.close);
  }

  public async fetchPriceTicks(symbols: string[], feed: AlpacaFeed, timeoutMs: number): Promise<Map<string, LivePriceTick>> {
    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
      axios.get(`${this.BASE_URLS.marketDataV2}/stocks/trades/latest`, {
        ...this.getRequestOptions(),
        params: { symbols: symbols.join(','), feed },
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );

    return new Map(
      Object.entries(response.data.trades).map(([symbol, trade]: [string, any]) => [symbol, { price: trade.p, time: Date.parse(trade.t) }]),
    );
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
    await this.removeBarsWithPastStockSplits();
  }

  public getMaxRequestDuration(timeframe: Timeframe): number {
    const isBuiltFromMinuteBars: boolean = timeframe.endsWith('m') || timeframe.endsWith('h');
    return isBuiltFromMinuteBars ? 14 * MS_PER_DAY : this.BARS_PER_REQUEST * timeframeToMilliseconds(timeframe);
  }

  public async getNewestBars(symbol: string, timeframe: Timeframe, endTime: number, feed: AlpacaFeed): Promise<Bars> {
    const queryParams = {
      limit: this.BARS_PER_REQUEST,
      start: new Date(0).toISOString(),
      end: new Date(endTime - 1).toISOString(),
      sort: 'desc',
    };

    const requestTime: number = clock.now();
    const data: any = await this.fetchBars(symbol, timeframe, feed, queryParams);
    return this.getSortedCompletedBars(this.createBars(symbol, timeframe, feed, data.bars ?? []), { startTime: 0, endTime }, requestTime);
  }

  public async deleteBarHistoryOnNewStockSplit(symbol: string, lastCheckTime: number): Promise<void> {
    const unhandledStockSplitIds: string[] = await this.getUnhandledStockSplitIds(symbol, lastCheckTime);

    if (unhandledStockSplitIds.length) {
      await database.deleteBarHistory(symbol, this.exchange);
      await database.writeHandledStockSplitIds(symbol, unhandledStockSplitIds);
    }
  }

  protected async getBars(symbol: string, timeframe: Timeframe, timeRange: TimeRange, feed: AlpacaFeed): Promise<Bars> {
    const queryParams = {
      limit: this.BARS_PER_REQUEST,
      start: new Date(timeRange.startTime).toISOString(),
      end: new Date(timeRange.endTime - 1).toISOString(),
    };

    const requestTime: number = clock.now();
    const data: any = await this.fetchBars(symbol, timeframe, feed, queryParams);
    const bars: Bars = this.getSortedCompletedBars(this.createBars(symbol, timeframe, feed, data.bars ?? []), timeRange, requestTime);

    if (data.next_page_token) {
      const remainingTimeRange: TimeRange = { startTime: bars.openTimes.at(bars.index) + 1, endTime: timeRange.endTime };
      bars.append(await this.getBars(symbol, timeframe, remainingTimeRange, feed));
    }

    return bars;
  }

  protected async getFirstBars(symbol: string, timeframe: Timeframe, startTime: number, feed: AlpacaFeed): Promise<Bars> {
    const queryParams = { limit: 1, start: new Date(startTime).toISOString() };
    const data: any = await this.fetchBars(symbol, timeframe, feed, queryParams);
    return this.createBars(symbol, timeframe, feed, data.bars ?? []);
  }

  private async fetchBars(symbol: string, timeframe: Timeframe, feed: AlpacaFeed, queryParams: any): Promise<any> {
    const url = `${this.BASE_URLS.marketDataV2}/stocks/${symbol}/bars`;
    const params = { timeframe: this.mapTimeframe(timeframe), adjustment: 'split', feed, ...queryParams };
    this.log('GET ' + this.createUrl(url, params));

    const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () => axios.get(url, { ...this.getRequestOptions(), params }));
    return response.data;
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

  // 1-time cleanup of database, deletes all bars of symbols that had stock splits so that future bars use the same price multiplier as past bars
  private async removeBarsWithPastStockSplits(): Promise<void> {
    const hadStockSplitCleanup: boolean = await database.readHadStockSplitCleanup();
    if (hadStockSplitCleanup) return;
    this.log(`Delete all database symbols with stock splits`);
    const stockSymbols: string[] = await database.readSymbolsWithBars(this.exchange);

    if (stockSymbols.length) {
      const stockSplits: AlpacaStockSplit[] = await this.fetchStockSplits(stockSymbols);
      const stockSplitSymbols: string[] = Array.from(new Set(stockSplits.map((stockSplit: AlpacaStockSplit) => stockSplit.symbol)));
      await Promise.all(stockSplitSymbols.map((symbol: string) => database.deleteBarHistory(symbol, this.exchange)));
    }

    await database.updateHadStockSplitCleanup();
  }

  private async getUnhandledStockSplitIds(symbol: string, lastCheckTime: number): Promise<string[]> {
    const stockSplits: AlpacaStockSplit[] = await this.fetchStockSplits([symbol], lastCheckTime - this.LATE_STOCK_SPLIT_LOOKBACK_MS);
    if (!stockSplits.length) return [];
    const handledStockSplitIds: string[] = await database.readHandledStockSplitIds(symbol);
    return stockSplits.map((stockSplit: AlpacaStockSplit) => stockSplit.id).filter((id: string) => !handledStockSplitIds.includes(id));
  }

  private async fetchStockSplits(symbols: string[], startTime?: number): Promise<AlpacaStockSplit[]> {
    this.log(`Get stock splits for ${symbols}`);
    const URL = `${this.BASE_URLS.marketDataV1}/corporate-actions`;
    const startDate: string = startTime ? new Date(startTime).toISOString().split('T')[0] : '2000-01-01';

    const stockSplits: AlpacaStockSplit[] = [];
    let pageToken: string | undefined;

    do {
      const queryParams = {
        symbols: symbols.join(','),
        start: startDate,
        types: 'forward_split,reverse_split',
        limit: 1000,
        ...(pageToken ? { page_token: pageToken } : {}),
      };

      this.log('GET ' + this.createUrl(URL, queryParams));
      const response: AxiosResponse = await this.marketDataRateLimiter.send(1, () =>
        axios.get(URL, { ...this.getRequestOptions(), params: queryParams }),
      );
      const actions = response.data.corporate_actions;
      stockSplits.push(...(actions.forward_splits ?? []), ...(actions.reverse_splits ?? []));
      pageToken = response.data.next_page_token;
    } while (pageToken);

    if (stockSplits.length) {
      this.log(`Found stock splits for ${stockSplits.map((stockSplit: AlpacaStockSplit) => stockSplit.symbol)}`);
    } else {
      this.log(`No stock splits for ${symbols}`);
    }

    return stockSplits;
  }

  private getRequestOptions(): AxiosRequestConfig {
    return {
      headers: {
        'APCA-API-KEY-ID': process.env.alpaca_api_key,
        'APCA-API-SECRET-KEY': process.env.alpaca_api_secret,
      },
    };
  }

  private async fetchSessions(market: string): Promise<AlpacaSession[]> {
    const queryParams = { start: '2001-01-01', end: '2100-12-31' };
    const URL = `${this.BASE_URLS.tradingV3}/calendar/${market}`;
    this.log('GET ' + this.createUrl(URL, queryParams));
    let response: AxiosResponse;

    try {
      response = await this.tradingRateLimiter.send(1, () => axios.get(URL, { ...this.getRequestOptions(), params: queryParams }));
    } catch (err) {
      throw new Error(`Failed to fetch the ${market} calendar: ${this.getErrorMessage(err)}`, { cause: err });
    }

    const sessions: AlpacaSession[] = response.data.calendar.map((calendarDay: any) => ({
      open: Date.parse(calendarDay.overnight_start ?? calendarDay.pre_start ?? calendarDay.core_start),
      close: Date.parse(calendarDay.post_end ?? calendarDay.core_end),
    }));

    if (!sessions.length || !sessions.every((session: AlpacaSession) => session.open < session.close)) {
      throw new Error(`Invalid Alpaca calendar for ${market} from ${queryParams.start} to ${queryParams.end}`);
    }

    return sessions;
  }

  private createBars(symbol: string, timeframe: Timeframe, feed: AlpacaFeed, alpacaBars: any[]): Bars {
    const bars = new Bars({ exchange: this.exchange, symbol, feed }, timeframe);

    alpacaBars.forEach((alpacaBar: any) => {
      const prices: BarPrices = { open: alpacaBar.o, high: alpacaBar.h, low: alpacaBar.l, close: alpacaBar.c };
      bars.add(new Date(alpacaBar.t).getTime(), prices, alpacaBar.v, alpacaBar.n);
    });

    return bars;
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
