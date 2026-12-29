import { describe, expect, it } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { BarBlock, TimeRange } from '@interfaces';
import { createBarBlocks, createBarsFromBlocks } from '../../src/data/bar-blocks';
import { createBarRow, createBars, getRows } from '../bar-helpers';

const AAPL: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Sip };
const TIME_RANGE: TimeRange = { startTime: -60_000, endTime: 180_000_000 };

function createRows(count: number, tradeCount?: number): any[] {
  return Array.from({ length: count }, (_, i) => ({ ...createBarRow(i * 60_000, i + 0.1), tradeCount }));
}

describe('bar blocks', () => {
  it('stores up to 1,000 bars per block and returns the same bars again', () => {
    const rows: any[] = createRows(2001, 5);
    const blocks: BarBlock[] = createBarBlocks(createBars(rows, AAPL, Timeframe._1Minute), TIME_RANGE);

    expect(blocks.map(({ symbol, feed, lastOpenTime, barCount }) => [symbol, feed, lastOpenTime, barCount])).toEqual([
      ['AAPL', AlpacaFeed.Sip, 59_940_000, 1000],
      ['AAPL', AlpacaFeed.Sip, 119_940_000, 1000],
      ['AAPL', AlpacaFeed.Sip, 120_000_000, 1],
    ]);

    const bars: Bars = createBarsFromBlocks(AAPL, Timeframe._1Minute, blocks);
    expect([bars.symbol, bars.feed, bars.timeframe, bars.lengthAtIndex]).toEqual(['AAPL', AlpacaFeed.Sip, Timeframe._1Minute, 2001]);
    expect(getRows(bars)).toEqual(rows);
  });

  it('covers the whole time range without a gap between the blocks', () => {
    const blocks: BarBlock[] = createBarBlocks(createBars(createRows(2001)), TIME_RANGE);

    expect(blocks.map(({ startTime, endTime }) => [startTime, endTime])).toEqual([
      [TIME_RANGE.startTime, 60_000_000],
      [60_000_000, 120_000_000],
      [120_000_000, TIME_RANGE.endTime],
    ]);
  });

  it('remembers a time range in which the exchange has no bars', () => {
    const blocks: BarBlock[] = createBarBlocks(createBars(), TIME_RANGE);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ ...TIME_RANGE, barCount: 0, lastOpenTime: undefined });
    expect(createBarsFromBlocks(AAPL, Timeframe._1Minute, blocks).lengthAtIndex).toBe(0);
  });

  it('keeps unknown trade counts unknown, also when only a part of the bars has them', () => {
    const rows: any[] = [...createRows(1000), createBarRow(60_000_000, 1), { ...createBarRow(60_060_000, 1), tradeCount: 0 }];
    const [firstBlock]: BarBlock[] = createBarBlocks(createBars(createRows(10)), TIME_RANGE);
    const bars: Bars = createBarsFromBlocks(AAPL, Timeframe._1Minute, createBarBlocks(createBars(rows), TIME_RANGE));

    expect(firstBlock.tradeCounts).toBeUndefined();
    expect(getRows(bars)).toEqual(rows);
  });

  it('refuses to store a bar with a missing value', () => {
    const rows: any[] = createRows(3);
    rows[1].volume = NaN;

    expect(() => createBarBlocks(createBars(rows), TIME_RANGE)).toThrow('volumes cannot be read for bar 1');
  });

  it('returns no bars without blocks', () => {
    expect(createBarsFromBlocks(AAPL, Timeframe._1Minute, []).lengthAtIndex).toBe(0);
  });
});
