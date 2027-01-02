import { BarPrices, Bars, Exchange, Timeframe } from '@shared';
import { ArchivePeriod, FundingPayment, LivePriceTick, RateLimitBudgetReport, TimeRange } from '@interfaces';
import axios, { AxiosResponse } from 'axios';
import { NS_PER_MS } from '@constants';
import ArchiveClient from './archive-client';
import BaseExchange from './base-exchange';
import RateLimiter from './rate-limiter';
import { clock, timeframeToMilliseconds, timeframeToMinutes } from '@utils';

export class Kucoin extends BaseExchange {
  readonly exchange = Exchange.Kucoin;
  readonly FUNDING_PAYMENTS_PER_REQUEST = 100;
  readonly ARCHIVE_PERIODS: ArchivePeriod[] = [ArchivePeriod.Day];
  readonly HAS_BARS_WITHOUT_TRADES = false;
  private readonly archiveClient = new ArchiveClient('https://historical-data.kucoin.com/data/futures');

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

  public getMaxRequestDuration(timeframe: Timeframe): number {
    const BARS_PER_REQUEST = 200;
    return BARS_PER_REQUEST * timeframeToMilliseconds(timeframe);
  }

  public async getNewestBars(symbol: string, timeframe: Timeframe, endTime: number): Promise<Bars> {
    if (!(await this.isValidSymbol(symbol))) throw new Error('Invalid symbol');
    const requestTime: number = clock.now();
    const klines: any[] = await this.fetchBars(symbol, timeframe, { to: endTime - 1 });
    return this.getSortedCompletedBars(this.createBars(symbol, timeframe, klines), { startTime: 0, endTime }, requestTime);
  }

  public async getArchivedBars(symbol: string, timeframe: Timeframe, period: ArchivePeriod, startTime: number): Promise<Bars> {
    const archivedSymbol: string = symbol.replace(/^XBTUSD/, 'BTCUSD');
    const rows: string[][] = await this.archiveClient.getBarRows(archivedSymbol, timeframe, period, startTime);
    return this.createBars(symbol, timeframe, this.halveDoubledVolumes(rows)).getSortedUniqueBars();
  }

  public async fetchFundingPayments(symbol: string, { startTime, endTime }: TimeRange): Promise<FundingPayment[]> {
    const fundingPayments: FundingPayment[] = [];
    let nextEndTime: number = endTime - 1;

    const URL = 'https://api-futures.kucoin.com/api/v1/contract/funding-rates';

    while (true) {
      const queryParams = { symbol, from: startTime, to: nextEndTime };
      this.log('GET ' + this.createUrl(URL, queryParams));
      const response: AxiosResponse = await this.rateLimiter.send(5, () => axios.get(URL, { params: queryParams }));

      const entries: any[] = this.getCheckedData(response) ?? [];
      fundingPayments.push(...entries.map((entry: any) => ({ time: entry.timepoint, rate: entry.fundingRate })));
      if (entries.length < this.FUNDING_PAYMENTS_PER_REQUEST) return fundingPayments.sort((a, b) => a.time - b.time);
      nextEndTime = entries.at(-1).timepoint - 1;
    }
  }

  protected async getBars(symbol: string, timeframe: Timeframe, timeRange: TimeRange): Promise<Bars> {
    const queryParams = { from: timeRange.startTime, to: timeRange.endTime - 1 };
    const requestTime: number = clock.now();
    const klines: any[] = await this.fetchBars(symbol, timeframe, queryParams);
    return this.getSortedCompletedBars(this.createBars(symbol, timeframe, klines), timeRange, requestTime);
  }

  protected async getFirstBars(symbol: string, timeframe: Timeframe, startTime: number): Promise<Bars> {
    const MIN_TIMESTAMP: number = 1_000_000_000_000; // Sept 2001 — minimum valid 13-digit ms timestamp
    const queryParams = { from: Math.max(startTime, MIN_TIMESTAMP) };
    return this.createBars(symbol, timeframe, await this.fetchBars(symbol, timeframe, queryParams));
  }

  private async fetchBars(symbol: string, timeframe: Timeframe, queryParams: any): Promise<any[]> {
    const URL = 'https://api-futures.kucoin.com/api/v1/kline/query';
    const params = { symbol, granularity: timeframeToMinutes(timeframe), ...queryParams };
    this.log('GET ' + this.createUrl(URL, params));

    const response: AxiosResponse = await this.rateLimiter.send(3, () => axios.get(URL, { params }));
    return this.getCheckedData(response);
  }

  private createBars(symbol: string, timeframe: Timeframe, klines: any[]): Bars {
    const bars = new Bars({ exchange: this.exchange, symbol }, timeframe);

    klines.forEach((kline: any) => {
      const prices: BarPrices = { open: Number(kline[1]), high: Number(kline[2]), low: Number(kline[3]), close: Number(kline[4]) };
      bars.add(Number(kline[0]), prices, Number(kline[5]));
    });

    return bars;
  }

  private halveDoubledVolumes(rows: string[][]): unknown[][] {
    const DOUBLED_VOLUME_START_TIME: number = Date.UTC(2025, 8, 29);

    return rows.map(([openTime, open, high, low, close, volume]) => {
      const isVolumeDoubled: boolean = Number(openTime) >= DOUBLED_VOLUME_START_TIME;
      return [openTime, open, high, low, close, isVolumeDoubled ? Number(volume) / 2 : volume];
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
