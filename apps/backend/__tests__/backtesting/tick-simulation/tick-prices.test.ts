import { describe, expect, it } from '@jest/globals';
import { AlpacaFeed, BarPrices, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { TickPatterns } from '@interfaces';
import { getTickPatterns } from '../../../src/backtesting/tick-simulation/tick-patterns';
import { getTickPrices } from '../../../src/backtesting/tick-simulation/tick-prices';
import { createBars, createPrices } from '../../bar-helpers';
import { createTickPatterns, VARIED_TICK_PATTERNS } from '../../tick-pattern-helpers';

const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
const SPY: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'SPY', feed: AlpacaFeed.Sip };
const BAR_PRICES: BarPrices = { open: 150, high: 200, low: 100, close: 175 };
const FIRST_PERCENTS: number[] = [45, 55, 60, 65, 70, 75, 80, 85, 90, 95];

function createTestBars(prices: BarPrices[], exchangeSymbol: ExchangeSymbol = BTCUSDT): Bars {
  const rows: any[] = prices.map((barPrices, i) => ({ openTime: i * 3_600_000, prices: barPrices, volume: 100, fundingRate: 0 }));
  return createBars(rows, exchangeSymbol, Timeframe._1Hour);
}

function getFirstPercents(bars: Bars): number[] {
  const tickPatterns: TickPatterns = createTickPatterns((_barType) => FIRST_PERCENTS.map((firstPercent) => [firstPercent, 0, 100]));
  return bars.getIndices().map((i) => Math.round(getTickPrices(bars, i, tickPatterns)[1] - BAR_PRICES.low));
}

describe('getTickPrices', () => {
  it('starts at the open, stretches the pattern to the height of the bar and ends at the close', () => {
    const tickPatterns: TickPatterns = createTickPatterns((_barType) => [[100, 47, 72, 0, 30]]);
    const bars: Bars = createTestBars([BAR_PRICES, { open: 60, high: 70, low: 50, close: 55.5 }]);
    expect(getTickPrices(bars, 0, tickPatterns)).toEqual([150, 200, 147, 172, 100, 130, 175]);
    expect(getTickPrices(bars, 1, tickPatterns)).toEqual([60, 70, 59.4, 64.4, 50, 56, 55.5]);
  });

  it.each([Exchange.Binance, Exchange.Kucoin])('only gives a coin on %s prices that its price steps allow', (exchange) => {
    const tickPatterns: TickPatterns = createTickPatterns((_barType) => [[40, 100, 60, 45, 0]]);
    const barPrices: BarPrices[] = [
      { open: 0.125, high: 0.1253, low: 0.125, close: 0.1251 },
      { open: 0.00000041, high: 0.00000044, low: 0.00000041, close: 0.00000042 },
      { open: 60_000, high: 60_000.3, low: 60_000, close: 60_000.1 },
    ];
    const bars: Bars = createTestBars(barPrices, { exchange, symbol: 'COIN' });

    expect(bars.getIndices().map((i) => getTickPrices(bars, i, tickPatterns))).toEqual([
      [0.125, 0.1251, 0.1253, 0.1252, 0.1251, 0.125, 0.1251],
      [0.00000041, 0.00000042, 0.00000044, 0.00000043, 0.00000042, 0.00000041, 0.00000042],
      [60_000, 60_000.1, 60_000.3, 60_000.2, 60_000.1, 60_000, 60_000.1],
    ]);
  });

  it('also gives a stock prices between 2 cents, because it is traded there as well', () => {
    const tickPatterns: TickPatterns = createTickPatterns((_barType) => [[25, 100, 0]]);
    const bars: Bars = createTestBars([{ open: 12.4, high: 12.42, low: 12.4, close: 12.41 }], SPY);
    expect(getTickPrices(bars, 0, tickPatterns).map((price) => Number(price.toFixed(6)))).toEqual([12.4, 12.405, 12.42, 12.4, 12.41]);
  });

  it.each(Object.values(Timeframe))(
    'starts at the open, touches exactly the high and the low and ends at the close of every bar in %s',
    (timeframe) => {
      const tickPatterns: TickPatterns = getTickPatterns(timeframe);
      const percents: number[] = [0, 1, 13, 29, 50, 64, 87, 99, 100];
      const lowsAndHeights: [number, number][] = [
        [0.1234, 0.0003],
        [0.1234, 0.0107],
        [93_517.3, 412.9],
        [0.00001234, 0.00000021],
      ];

      const barPrices: BarPrices[] = lowsAndHeights.flatMap(([low, height]) => {
        const getPrice = (percent: number): number => Number((low + (percent / 100) * height).toFixed(8));

        const createBarPrices = (open: number, close: number): BarPrices => ({
          open: getPrice(open),
          high: getPrice(100),
          low: getPrice(0),
          close: getPrice(close),
        });

        return percents.flatMap((open) => percents.map((close) => createBarPrices(open, close)));
      });

      for (const exchangeSymbol of [BTCUSDT, SPY]) {
        const bars: Bars = createTestBars(barPrices, exchangeSymbol);

        const touchedPrices: BarPrices[] = bars.getIndices().map((i) => {
          const tickPrices: number[] = getTickPrices(bars, i, tickPatterns);
          return { open: tickPrices[0], high: Math.max(...tickPrices), low: Math.min(...tickPrices), close: tickPrices.at(-1)! };
        });

        expect(touchedPrices).toEqual(barPrices);
      }
    },
  );

  it('stays within a bar whose prices have endless decimals', () => {
    const { open, high, low, close }: BarPrices = { open: 1 / 3, high: 2 / 3, low: 1 / 7, close: 3 / 7 };
    const tickPrices: number[] = getTickPrices(createTestBars([{ open, high, low, close }]), 0, VARIED_TICK_PATTERNS);
    expect(Math.min(...tickPrices)).toBeCloseTo(low, 9);
    expect(Math.max(...tickPrices)).toBeCloseTo(high, 9);
  });

  it('never gives the same price twice in a row', () => {
    const tickPatterns: TickPatterns = createTickPatterns((_barType) => [[0, 40, 40, 80, 100]]);
    const bars: Bars = createTestBars([{ open: 100, high: 200, low: 100, close: 200 }]);
    expect(getTickPrices(bars, 0, tickPatterns)).toEqual([100, 140, 180, 200]);
  });

  it('takes the pattern for the height of a bar compared with the bars before it', () => {
    const HEIGHT_SECTION_INDEX = 2;
    const SMALL_BAR_SECTION = '0';

    const tickPatterns: TickPatterns = createTickPatterns((barType) => {
      return barType[HEIGHT_SECTION_INDEX] === SMALL_BAR_SECTION ? [[0, 100]] : [[100, 0]];
    });

    const wildPrices: BarPrices = { open: 150, high: 200, low: 100, close: 150 };
    const calmPrices: BarPrices = { open: 150, high: 160, low: 140, close: 150 };
    const bars: Bars = createTestBars([wildPrices, calmPrices, wildPrices]);
    expect(getTickPrices(bars, 0, tickPatterns)).toEqual([150, 200, 100, 150]);
    expect(getTickPrices(bars, 1, tickPatterns)).toEqual([150, 140, 160, 150]);
    expect(getTickPrices(bars, 2, tickPatterns)).toEqual([150, 200, 100, 150]);
  });

  it('gives the same bar the same pattern, no matter which bar comes first', () => {
    const bars: Bars = createTestBars(Array(1000).fill(BAR_PRICES));
    expect(getFirstPercents(bars.getNewestBars(700))).toEqual(getFirstPercents(bars).slice(-700));
  });

  it('uses all fitting patterns equally often', () => {
    const firstPercents: number[] = getFirstPercents(createTestBars(Array(1000).fill(BAR_PRICES)));

    for (const firstPercent of FIRST_PERCENTS) {
      const useCount: number = firstPercents.filter((value) => value === firstPercent).length;
      expect(Math.abs(useCount - firstPercents.length / FIRST_PERCENTS.length)).toBeLessThanOrEqual(5);
    }
  });

  it('gives a bar without movement a single tick', () => {
    expect(getTickPrices(createTestBars([createPrices(0.1)]), 0, VARIED_TICK_PATTERNS)).toEqual([0.1]);
  });

  it('gives a bar the same ticks no matter which bars follow', () => {
    const barPrices: BarPrices[] = [BAR_PRICES, { open: 175, high: 180, low: 90, close: 95 }, { open: 95, high: 400, low: 95, close: 390 }];
    const tickPrices: number[] = getTickPrices(createTestBars(barPrices.slice(0, 2)), 1, VARIED_TICK_PATTERNS);
    expect(getTickPrices(createTestBars(barPrices), 1, VARIED_TICK_PATTERNS)).toEqual(tickPrices);
  });
});
