import { describe, expect, it, jest } from '@jest/globals';
import { BacktestSignal, BarCandlestickPatterns, BarPrices, Bars, Signal } from '@shared';
import CandlestickPatternsController from '../../src/patterns/candlestick-patterns';
import CandlestickPatterns from '../../src/strategies/candlestick-patterns';
import { createBars, createPrices } from '../bar-helpers';

function createBarsWithPrices(prices: BarPrices[]): Bars {
  return createBars(prices.map((barPrices, i) => ({ openTime: i * 60_000, prices: barPrices, volume: 0, fundingRate: 0 })));
}

function runStrategy(patterns: BarCandlestickPatterns): { signals: readonly BacktestSignal[]; state: any } {
  jest.spyOn(CandlestickPatternsController.prototype, 'stepCandlestickPatterns').mockImplementationOnce((bars: Bars) => {
    bars.candlestickPatterns.set(bars.index - 1, patterns);
  });

  const bars: Bars = createBarsWithPrices([createPrices(100), { open: 105, high: 108, low: 103, close: 107 }]);
  const state: any = {};

  new CandlestickPatterns().stepSetSignals(bars, state, { minScore: 1 });

  return { signals: bars.getSignals(1), state };
}

describe('candlestick patterns strategy', () => {
  it('marks the bar done and sizes a bullish signal by the absolute net score at the bar open', () => {
    const { signals, state } = runStrategy({ hammer: true, invertedHammer: true });

    expect(signals).toHaveLength(1);

    expect(signals[0]).toEqual(
      expect.objectContaining({
        signal: Signal.Buy,
        size: 2,
        price: 105,
      }),
    );

    expect(state.barDone).toBe(true);
  });

  it('marks the bar done and sizes a bearish signal by the absolute net score at the bar open', () => {
    const { signals, state } = runStrategy({ hangingMan: true, shootingStar: true });

    expect(signals).toHaveLength(1);

    expect(signals[0]).toEqual(
      expect.objectContaining({
        signal: Signal.Sell,
        size: 2,
        price: 105,
      }),
    );

    expect(state.barDone).toBe(true);
  });

  it('detects a pattern of 3 candles in their order', () => {
    const bars: Bars = createBarsWithPrices([
      { open: 110, high: 111, low: 99, close: 100 },
      { open: 98, high: 99, low: 96, close: 97 },
      { open: 98, high: 109, low: 97, close: 108 },
      createPrices(108),
    ]);

    new CandlestickPatterns().stepSetSignals(bars, {}, { minScore: 1 });

    expect(bars.candlestickPatterns.get(2)?.morningStar).toBe(true);
  });

  it('detects patterns ending at the previous candle and ignores the current one', () => {
    const bars: Bars = createBarsWithPrices([
      { open: 100, high: 110, low: 100, close: 110 },
      { open: 111, high: 111, low: 99, close: 99 },
      { open: 98, high: 120, low: 98, close: 120 },
    ]);

    const state: any = {};

    new CandlestickPatterns().stepSetSignals(bars, state, { minScore: 1 });

    expect(bars.candlestickPatterns.get(1)).toEqual({ bearishMarubozu: true, bearishEngulfing: true });
    expect(bars.candlestickPatterns.get(2)).toBeUndefined();

    expect(bars.getSignals(2)).toEqual([
      expect.objectContaining({
        signal: Signal.Sell,
        size: 2,
        price: 98,
      }),
    ]);

    expect(state.barDone).toBe(true);
  });

  it('does not count a candle that closes at its open as rising', () => {
    const bars: Bars = createBarsWithPrices([
      { open: 110, high: 110, low: 100, close: 100 },
      { open: 105, high: 106, low: 104, close: 105 },
      createPrices(100),
    ]);

    new CandlestickPatterns().stepSetSignals(bars, {}, { minScore: 1 });

    expect(bars.candlestickPatterns.get(1)).toEqual({ doji: true });
    expect(bars.getSignals(2)).toEqual([]);
  });

  it('marks the bar done even when the previous candle has no pattern', () => {
    const bars: Bars = createBarsWithPrices([createPrices(100), createPrices(100)]);
    const state: any = {};

    new CandlestickPatterns().stepSetSignals(bars, state, { minScore: 1 });

    expect(bars.getSignals(1)).toEqual([]);
    expect(state.barDone).toBe(true);
  });
});
