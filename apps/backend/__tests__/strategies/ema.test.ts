import { describe, expect, it } from '@jest/globals';
import { Bars, Signal } from '@shared';
import Ema from '../../src/strategies/ema';
import { createBars, createPrices } from '../bar-helpers';

describe('EMA strategy', () => {
  it.each([false, true])('does not treat a tick pullback as a bar reversal when positionActive is %s', (positionActive) => {
    const strategy = new Ema();
    const state = { positionActive };
    const PARAMS = { periodEntry: 1, periodExit: 1 };
    const bars: Bars = createBars();

    [99, 100].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      strategy.stepSetSignals(bars, state, PARAMS);
    });

    bars.add(120_000, createPrices(105), 100);
    strategy.stepSetSignals(bars, state, PARAMS);
    expect(bars.getSignals(bars.index)).toEqual([]);

    bars.setPrices(bars.index, createPrices(103));
    strategy.stepSetSignals(bars, state, PARAMS);

    expect(bars.getSignals(bars.index)).toEqual([]);
    expect(state.positionActive).toBe(positionActive);
  });

  it('does not complete the warm-up by counting repeated ticks as additional bars', () => {
    const strategy = new Ema();
    const state = {};
    const PARAMS = { periodEntry: 2, periodExit: 3 };
    const bars: Bars = createBars();

    [100, 101].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      strategy.stepSetSignals(bars, state, PARAMS);
    });

    bars.add(120_000, createPrices(102), 100);

    for (const price of [102, 104, 102]) {
      bars.setPrices(bars.index, createPrices(price));
      strategy.stepSetSignals(bars, state, PARAMS);
      expect(bars.getSignals(bars.index)).toEqual([]);
    }
  });

  it('preserves historical entry, exit, and reversal signals with different EMA periods', () => {
    const strategy = new Ema();
    const state: any = {};
    const PARAMS = { periodEntry: 1, periodExit: 2 };
    const bars: Bars = createBars();
    const PRICES: number[] = [100, 102, 104, 101, 99, 103, 98];
    const EXPECTED: Signal[][] = [[], [], [], [Signal.Sell], [], [Signal.ExitAll, Signal.Buy], [Signal.ExitAll, Signal.Sell]];

    PRICES.forEach((price, index) => {
      state.barDone = false;
      bars.add(index * 60_000, createPrices(price), 100);
      strategy.stepSetSignals(bars, state, PARAMS);

      expect(bars.getSignals(bars.index).map((s) => s.signal)).toEqual(EXPECTED[index]);
      expect(bars.getSignals(bars.index).every((s) => s.price === price)).toBe(true);
      expect(state.barDone).toBe(EXPECTED[index].length > 0);
    });

    expect(state.positionActive).toBe(true);
  });

  it('exits without reversing when only the exit EMA changes direction across bars', () => {
    const strategy = new Ema();
    const state: any = { positionActive: true };
    const PARAMS = { periodEntry: 3, periodExit: 1 };
    const bars: Bars = createBars();

    [100, 102, 104, 106, 108].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      strategy.stepSetSignals(bars, state, PARAMS);
      expect(bars.getSignals(bars.index)).toEqual([]);
    });

    bars.add(300_000, createPrices(109), 100);
    strategy.stepSetSignals(bars, state, PARAMS);
    expect(bars.getSignals(bars.index)).toEqual([]);

    bars.setPrices(bars.index, createPrices(107));
    strategy.stepSetSignals(bars, state, PARAMS);

    expect(bars.getSignals(bars.index)).toEqual([{ signal: Signal.ExitAll, price: 107 }]);
    expect(state.positionActive).toBe(false);
    expect(state.barDone).toBe(true);
  });
});
