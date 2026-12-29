import { AlpacaFeed, Bars, Exchange, Timeframe } from '@shared';
import { BarBlockRange, FundingPayment, TimeRange } from '@interfaces';
import { getGaps, isInTimeRange } from '@utils';
import { createBars, getRows } from '../bar-helpers';

interface FakeBlock extends TimeRange {
  rows: any[];
}

export default class FakeDatabase {
  public writtenOpenTimes: number[] = [];
  public writtenRanges: TimeRange[] = [];
  public fundingRanges: TimeRange[] = [];
  private blocks: FakeBlock[] = [];
  private lastBarFetchTime?: number;
  private fundingPayments: FundingPayment[] = [];

  public storeCompleteHistory(rows: any[]): void {
    this.blocks = rows.length ? [{ startTime: 0, endTime: rows.at(-1).openTime + 1, rows }] : [];
  }

  public async readBarBlockRanges(): Promise<BarBlockRange[]> {
    return this.getSortedBlocks().map(({ startTime, endTime, rows }) => ({
      startTime,
      endTime,
      barCount: rows.length,
      lastOpenTime: rows.at(-1)?.openTime,
    }));
  }

  public async readBars(symbol: string, timeframe: Timeframe, exchange: Exchange, startTime: number, feed?: AlpacaFeed): Promise<Bars> {
    const rows: any[] = this.getSortedBlocks().flatMap((block) => (block.startTime >= startTime ? block.rows : []));
    return createBars(rows, { exchange, symbol, feed }, timeframe);
  }

  public async writeBars(bars: Bars, timeRange: TimeRange): Promise<void> {
    for (const gap of getGaps(this.getSortedBlocks(), timeRange)) {
      const rows: any[] = getRows(bars).filter((row) => isInTimeRange(row.openTime, gap));
      this.blocks.push({ ...gap, rows });
      this.writtenRanges.push(gap);
      this.writtenOpenTimes.push(...rows.map((row) => row.openTime));
    }
  }

  public async deleteTimeRangeSince(
    _symbol: string,
    _timeframe: Timeframe,
    _exchange: Exchange,
    startTimeWithoutBars: number,
  ): Promise<void> {
    this.blocks = this.blocks
      .filter(({ startTime }) => startTime < startTimeWithoutBars)
      .map((block) => ({ ...block, endTime: Math.min(block.endTime, startTimeWithoutBars) }));
  }

  public async deleteBarHistory(): Promise<void> {
    this.blocks = [];
    this.lastBarFetchTime = undefined;
  }

  public async readLastBarFetchTime(): Promise<number | undefined> {
    return this.lastBarFetchTime;
  }

  public async updateLastBarFetchTime(_symbol: string, _timeframe: Timeframe, _exchange: Exchange, fetchTime: number): Promise<void> {
    this.lastBarFetchTime = fetchTime;
  }

  public async readHandledStockSplitIds(): Promise<string[]> {
    return [];
  }

  public async readBinanceRateLimit(): Promise<any> {
    return null;
  }

  public async updateBinanceRateLimit(): Promise<void> {}

  public async readFundingRanges(): Promise<TimeRange[]> {
    return [...this.fundingRanges].sort((a, b) => a.startTime - b.startTime);
  }

  public async readFundingPayments(_exchange: Exchange, _symbol: string, { startTime, endTime }: TimeRange): Promise<FundingPayment[]> {
    return this.fundingPayments.filter(({ time }) => time >= startTime && time < endTime).sort((a, b) => a.time - b.time);
  }

  public async writeFundingPayments(_exchange: Exchange, _symbol: string, payments: FundingPayment[], timeRange: TimeRange): Promise<void> {
    this.fundingPayments.push(...payments);
    this.fundingRanges.push(timeRange);
  }

  public deleteFundingPayments(): void {
    this.fundingPayments = [];
    this.fundingRanges = [];
  }

  private getSortedBlocks(): FakeBlock[] {
    return [...this.blocks].sort((a, b) => a.startTime - b.startTime);
  }
}
