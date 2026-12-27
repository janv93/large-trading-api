import { describe, expect, it } from '@jest/globals';
import { Bars, Signal } from '@shared';
import Macd from '../../src/strategies/macd';
import { createBars, createPrices } from '../bar-helpers';

describe('MACD strategy', () => {
  it.each([
    { prices: [100, 100, 100, 103], ticks: [109, 109, 108], positionActive: false, positionActiveType: Signal.Buy },
    { prices: [100, 100, 100, 97], ticks: [91, 91, 92], positionActive: false, positionActiveType: Signal.Sell },
    { prices: [100, 100, 100, 103], ticks: [109, 109, 108], positionActive: true, positionActiveType: Signal.Buy },
    { prices: [100, 100, 100, 97], ticks: [91, 91, 92], positionActive: true, positionActiveType: Signal.Sell },
  ])(
    'ignores a tick reversal for $positionActiveType with positionActive=$positionActive',
    ({ prices, ticks, positionActive, positionActiveType }) => {
      const strategy = new Macd();
      const state = { positionActive, positionActiveType };
      const PARAMS = { fast: 1, slow: 2, signal: 2 };
      const bars: Bars = createBars();

      prices.forEach((price, index) => {
        bars.add(index * 60_000, createPrices(price), 100);
        strategy.stepSetSignals(bars, state, PARAMS);
        expect(bars.getSignals(bars.index)).toEqual([]);
      });

      bars.add(240_000, createPrices(ticks[0]), 100);

      for (const price of ticks) {
        bars.setPrices(bars.index, createPrices(price));
        strategy.stepSetSignals(bars, state, PARAMS);
        expect(bars.getSignals(bars.index)).toEqual([]);
        expect(state.positionActive).toBe(positionActive);
        expect(state.positionActiveType).toBe(positionActiveType);
      }
    },
  );

  it('waits for two completed histograms instead of counting ticks toward warm-up', () => {
    const strategy = new Macd();
    const state = {};
    const PARAMS = { fast: 1, slow: 2, signal: 2 };
    const bars: Bars = createBars();

    [100, 100].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      strategy.stepSetSignals(bars, state, PARAMS);
    });

    bars.add(120_000, createPrices(102), 100);

    for (const price of [102, 104, 103]) {
      bars.setPrices(bars.index, createPrices(price));
      strategy.stepSetSignals(bars, state, PARAMS);
      expect(bars.getSignals(bars.index)).toEqual([]);
    }

    bars.add(180_000, createPrices(106), 100);

    for (const price of [106, 109, 108]) {
      bars.setPrices(bars.index, createPrices(price));
      strategy.stepSetSignals(bars, state, PARAMS);
      expect(bars.getSignals(bars.index)).toEqual([]);
    }
  });

  it.each([1, -1])('preserves historical entries and exits for price direction %s', (direction) => {
    const strategy = new Macd();
    const state: any = {};
    const PARAMS = { fast: 1, slow: 2, signal: 2 };
    const bars: Bars = createBars();
    const PRICES: number[] = [100, 100, 100, 103, 109, 115, 100, 98, 90, 84, 100, 105];
    const firstEntry: Signal = direction === 1 ? Signal.Sell : Signal.Buy;
    const secondEntry: Signal = direction === 1 ? Signal.Buy : Signal.Sell;
    const expected: Signal[][] = [
      [],
      [],
      [],
      [],
      [],
      [Signal.ExitAll, firstEntry],
      [],
      [Signal.ExitAll],
      [],
      [Signal.ExitAll, secondEntry],
      [],
      [Signal.ExitAll],
    ];

    PRICES.forEach((price, index) => {
      const closePrice: number = 100 + (price - 100) * direction;
      state.barDone = false;
      bars.add(index * 60_000, createPrices(closePrice), 100);
      strategy.stepSetSignals(bars, state, PARAMS);

      expect(bars.getSignals(bars.index).map((s) => s.signal)).toEqual(expected[index]);
      expect(bars.getSignals(bars.index).every((s) => s.price === closePrice)).toBe(true);
      expect(state.barDone).toBe(expected[index].length > 0);

      if (index === 5) {
        expect(state.positionActive).toBe(true);
        expect(state.positionActiveType).toBe(firstEntry);
      }

      if (index === 7) expect(state.positionActive).toBe(false);

      if (index === 9) {
        expect(state.positionActive).toBe(true);
        expect(state.positionActiveType).toBe(secondEntry);
      }
    });

    expect(state.positionActive).toBe(false);
  });

  it('does not enter positions when histogram reversals remain below the entry threshold', () => {
    const strategy = new Macd();
    const state: any = {};
    const PARAMS = { fast: 1, slow: 2, signal: 2 };
    const bars: Bars = createBars();
    const PRICES: number[] = [100, 100, 100, 103, 109, 115, 100, 98, 90, 84, 100, 105];

    PRICES.forEach((price, index) => {
      bars.add(index * 60_000, createPrices(100 + (price - 100) * 0.001), 100);
      strategy.stepSetSignals(bars, state, PARAMS);
      expect(bars.getSignals(bars.index)).toEqual([]);
    });

    expect(state.positionActive).toBeUndefined();
  });
});
