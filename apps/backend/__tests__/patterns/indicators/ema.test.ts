import { describe, expect, it, jest } from '@jest/globals';
import { Bars, Indicator, NumberColumn } from '@shared';
import { stepEma } from '../../../src/patterns/indicators/ema';
import { createBar, createBars, getValue } from '../../bar-helpers';

describe('stepEma', () => {
  it('waits for the initial period and preserves historical EMA values', () => {
    const bars: Bars = createBars();
    const PRICES: number[] = [100, 104, 102, 110, 106];
    const EXPECTED: (number | undefined)[] = [undefined, undefined, 102, 106, 106];

    PRICES.forEach((price, index) => {
      bars.add(createBar(index * 60_000, price));
      stepEma(bars, 3);
      expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index)).toBe(EXPECTED[index]);
    });

    expect(bars.getIndices().map((i) => getValue(bars.getIndicator(Indicator.Ema, 3), i))).toEqual(EXPECTED);
  });

  it('recalculates the initial average while its last bar is ongoing', () => {
    const bars: Bars = createBars([createBar(0, 100), createBar(60_000, 100), createBar(120_000, 110)]);
    stepEma(bars, 3);
    expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index)).toBeCloseTo(310 / 3);

    bars.closePrices.set(bars.index, 120);
    stepEma(bars, 3);
    expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index)).toBeCloseTo(320 / 3);
  });

  it('uses the previous completed EMA for every tick and advances only with a new bar', () => {
    const bars: Bars = createBars([createBar(0, 100), createBar(60_000, 100), createBar(120_000, 100)]);
    stepEma(bars, 3);
    bars.add(createBar(180_000, 110));

    const PRICES: number[] = [110, 110, 90, 120];
    const EXPECTED: number[] = [105, 105, 95, 110];

    PRICES.forEach((price, index) => {
      bars.closePrices.set(bars.index, price);
      stepEma(bars, 3);
      expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index)).toBe(EXPECTED[index]);
      expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index - 1)).toBe(100);
    });

    bars.add(createBar(240_000, 130));
    stepEma(bars, 3);
    expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index)).toBe(120);
    expect(getValue(bars.getIndicator(Indicator.Ema, 3), bars.index - 1)).toBe(110);
  });

  it.each([
    { period: 1, warmup: 0, completedEma: 130, currentEma: 140 },
    { period: 3, warmup: 2, completedEma: 110, currentEma: 125 },
    { period: 3, warmup: 5, completedEma: 115, currentEma: 127.5 },
  ])('corrects a frozen EMA with period $period after $warmup warm-up bars', ({ period, warmup, completedEma, currentEma }) => {
    const bars: Bars = createBars();

    for (let i = 0; i < warmup; i++) {
      bars.add(createBar(i * 60_000, 100));
      stepEma(bars, period);
    }

    bars.add(createBar(warmup * 60_000, 110));
    stepEma(bars, period);
    expect(getValue(bars.getIndicator(Indicator.Ema, period), bars.index)).not.toBe(completedEma);

    bars.closePrices.set(bars.index, 130);
    bars.add(createBar((warmup + 1) * 60_000, 140));
    bars.getIndicator(Indicator.Ema, 99).set(bars.index, 100);
    stepEma(bars, period);
    const emas: NumberColumn = bars.getIndicator(Indicator.Ema, period);
    const recalculatedEma: number = emas.at(bars.index - 1);

    for (let i = 0; i < 3; i++) {
      stepEma(bars, period);
      expect(emas.at(bars.index - 1)).toBe(recalculatedEma);
      expect(getValue(bars.getIndicator(Indicator.Ema, period), bars.index - 1)).toBeCloseTo(completedEma);
      expect(getValue(bars.getIndicator(Indicator.Ema, period), bars.index)).toBeCloseTo(currentEma);
    }

    bars.closePrices.set(bars.index, 160);
    stepEma(bars, period);
    expect(emas.at(bars.index - 1)).toBe(recalculatedEma);
    expect(getValue(bars.getIndicator(Indicator.Ema, period), bars.index - 1)).toBeCloseTo(completedEma);
    expect(getValue(bars.getIndicator(Indicator.Ema, period), bars.index)).toBeCloseTo(currentEma + 40 / (period + 1));
  });

  it('recognizes zero as an already calculated EMA', () => {
    const bars: Bars = createBars([createBar(0, 100)]);
    stepEma(bars, 1);
    bars.add(createBar(60_000, 0));
    stepEma(bars, 1);
    const emas: NumberColumn = bars.getIndicator(Indicator.Ema, 1);
    const setEma = jest.spyOn(emas, 'set');

    stepEma(bars, 1);

    expect(setEma.mock.calls).toEqual([[1, 0]]);
    expect(emas.at(0)).toBe(100);
  });

  it('starts a period with decimals with the average of its whole bars', () => {
    const bars: Bars = createBars();

    [10, 20, 40, 75].forEach((price, i) => {
      bars.add(createBar(i * 60_000, price));
      stepEma(bars, 2.2);
    });

    const emas: NumberColumn = bars.getIndicator(Indicator.Ema, 2.2);
    expect([0, 1, 2].map((i) => getValue(emas, i))).toEqual([undefined, undefined, 15]);
    expect(emas.at(3)).toBeCloseTo(15 + (75 - 15) * (2 / 3.2));
  });

  it('preserves other indicators and EMA periods', () => {
    const bars: Bars = createBars([createBar(0, 100), createBar(60_000, 110), createBar(120_000, 120)]);
    bars.getIndicator(Indicator.Rsi).set(bars.index, 50);
    bars.getIndicator(Indicator.Ema, 5).set(bars.index, 115);

    stepEma(bars, 3);

    expect(bars.getIndicator(Indicator.Rsi).at(bars.index)).toBe(50);
    expect(bars.getIndicator(Indicator.Ema, 5).at(bars.index)).toBe(115);
    expect(bars.getIndicator(Indicator.Ema, 3).at(bars.index)).toBe(110);
  });
});
