import { describe, expect, it } from '@jest/globals';
import { AlpacaFeed, Bar, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { BarBlock } from '@interfaces';
import { createBarBlocks, createBarsFromBlocks } from '../../src/data/bar-blocks';
import { createBar, createBars, getRows } from '../bar-helpers';

const AAPL: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Sip };

function createRows(count: number, tradeCount?: number): Bar[] {
  return Array.from({ length: count }, (_, i) => ({ ...createBar(i * 60_000, i + 0.1), tradeCount }));
}

describe('bar blocks', () => {
  it('stores up to 1,000 bars per block and returns the same bars again', () => {
    const rows: Bar[] = createRows(2001, 5);
    const blocks: BarBlock[] = createBarBlocks(createBars(rows, AAPL, Timeframe._1Minute));

    expect(blocks.map(({ symbol, feed, firstOpenTime, lastOpenTime }) => [symbol, feed, firstOpenTime, lastOpenTime])).toEqual([
      ['AAPL', AlpacaFeed.Sip, 0, 59_940_000],
      ['AAPL', AlpacaFeed.Sip, 60_000_000, 119_940_000],
      ['AAPL', AlpacaFeed.Sip, 120_000_000, 120_000_000],
    ]);

    const bars: Bars = createBarsFromBlocks(AAPL, Timeframe._1Minute, blocks);
    expect([bars.symbol, bars.feed, bars.timeframe, bars.count]).toEqual(['AAPL', AlpacaFeed.Sip, Timeframe._1Minute, 2001]);
    expect(getRows(bars)).toEqual(rows);
  });

  it('keeps unknown trade counts unknown, also when only a part of the bars has them', () => {
    const rows: Bar[] = [...createRows(1000), createBar(60_000_000, 1), { ...createBar(60_060_000, 1), tradeCount: 0 }];
    const [firstBlock]: BarBlock[] = createBarBlocks(createBars(createRows(10)));
    const bars: Bars = createBarsFromBlocks(AAPL, Timeframe._1Minute, createBarBlocks(createBars(rows)));

    expect(firstBlock.tradeCounts).toBeUndefined();
    expect(getRows(bars)).toEqual(rows);
  });

  it('refuses to store a bar with a missing value', () => {
    const rows: Bar[] = createRows(3);
    rows[1].volume = NaN;

    expect(() => createBarBlocks(createBars(rows))).toThrow('volumes cannot be read for bar 1');
  });

  it('returns no bars without blocks', () => {
    expect(createBarBlocks(createBars())).toEqual([]);
    expect(createBarsFromBlocks(AAPL, Timeframe._1Minute, []).count).toBe(0);
  });
});
