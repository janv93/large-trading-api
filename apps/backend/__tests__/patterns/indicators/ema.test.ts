import { describe, expect, it, jest } from '@jest/globals';
import { Bars, NumberColumn } from '@shared';
import { stepEma } from '../../../src/patterns/indicators/ema';
import { createBarRow, createBars, createPrices, getValue } from '../../bar-helpers';

describe('stepEma', () => {
  it('waits for the initial period and preserves historical EMA values', () => {
    const bars: Bars = createBars();
    const PRICES: number[] = [100, 104, 102, 110, 106];
    const EXPECTED: (number | undefined)[] = [undefined, undefined, 102, 106, 106];

    PRICES.forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      stepEma(bars, 3);
      expect(getValue(bars.emas.get(3)!, bars.index)).toBe(EXPECTED[index]);
    });

    expect(bars.getIndices().map((i) => getValue(bars.emas.get(3)!, i))).toEqual(EXPECTED);
  });

  it('recalculates the initial average while its last bar is ongoing', () => {
    const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 100), createBarRow(120_000, 110)]);
    stepEma(bars, 3);
    expect(getValue(bars.emas.get(3)!, bars.index)).toBeCloseTo(310 / 3);

    bars.closePrices.set(bars.index, 120);
    stepEma(bars, 3);
    expect(getValue(bars.emas.get(3)!, bars.index)).toBeCloseTo(320 / 3);
  });

  it('uses the previous completed EMA for every tick and advances only with a new bar', () => {
    const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 100), createBarRow(120_000, 100)]);
    stepEma(bars, 3);
    bars.add(180_000, createPrices(110), 100);

    const PRICES: number[] = [110, 110, 90, 120];
    const EXPECTED: number[] = [105, 105, 95, 110];

    PRICES.forEach((price, index) => {
      bars.closePrices.set(bars.index, price);
      stepEma(bars, 3);
      expect(getValue(bars.emas.get(3)!, bars.index)).toBe(EXPECTED[index]);
      expect(getValue(bars.emas.get(3)!, bars.index - 1)).toBe(100);
    });

    bars.add(240_000, createPrices(130), 100);
    stepEma(bars, 3);
    expect(getValue(bars.emas.get(3)!, bars.index)).toBe(120);
    expect(getValue(bars.emas.get(3)!, bars.index - 1)).toBe(110);
  });

  it.each([
    { period: 1, warmup: 0, completedEma: 130, currentEma: 140 },
    { period: 3, warmup: 2, completedEma: 110, currentEma: 125 },
    { period: 3, warmup: 5, completedEma: 115, currentEma: 127.5 },
  ])('corrects a frozen EMA with period $period after $warmup warm-up bars', ({ period, warmup, completedEma, currentEma }) => {
    const bars: Bars = createBars();

    for (let i = 0; i < warmup; i++) {
      bars.add(i * 60_000, createPrices(100), 100);
      stepEma(bars, period);
    }

    bars.add(warmup * 60_000, createPrices(110), 100);
    stepEma(bars, period);
    expect(getValue(bars.emas.get(period)!, bars.index)).not.toBe(completedEma);

    bars.closePrices.set(bars.index, 130);
    bars.add((warmup + 1) * 60_000, createPrices(140), 100);
    bars.emas.getOrAdd(99).set(bars.index, 100);
    stepEma(bars, period);
    const emas: NumberColumn = bars.emas.get(period)!;
    const recalculatedEma: number = emas.at(bars.index - 1);

    for (let i = 0; i < 3; i++) {
      stepEma(bars, period);
      expect(emas.at(bars.index - 1)).toBe(recalculatedEma);
      expect(getValue(bars.emas.get(period)!, bars.index - 1)).toBeCloseTo(completedEma);
      expect(getValue(bars.emas.get(period)!, bars.index)).toBeCloseTo(currentEma);
    }

    bars.closePrices.set(bars.index, 160);
    stepEma(bars, period);
    expect(emas.at(bars.index - 1)).toBe(recalculatedEma);
    expect(getValue(bars.emas.get(period)!, bars.index - 1)).toBeCloseTo(completedEma);
    expect(getValue(bars.emas.get(period)!, bars.index)).toBeCloseTo(currentEma + 40 / (period + 1));
  });

  it('recognizes zero as an already calculated EMA', () => {
    const bars: Bars = createBars([createBarRow(0, 100)]);
    stepEma(bars, 1);
    bars.add(60_000, createPrices(0), 100);
    stepEma(bars, 1);
    const emas: NumberColumn = bars.emas.get(1)!;
    const setEma = jest.spyOn(emas, 'set');

    stepEma(bars, 1);

    expect(setEma.mock.calls).toEqual([[1, 0]]);
    expect(emas.at(0)).toBe(100);
  });

  it('starts a period with decimals with the average of its whole bars', () => {
    const bars: Bars = createBars();

    [10, 20, 40, 75].forEach((price, i) => {
      bars.add(i * 60_000, createPrices(price), 100);
      stepEma(bars, 2.2);
    });

    const emas: NumberColumn = bars.emas.get(2.2)!;
    expect([0, 1, 2].map((i) => getValue(emas, i))).toEqual([undefined, undefined, 15]);
    expect(emas.at(3)).toBeCloseTo(15 + (75 - 15) * (2 / 3.2));
  });

  it('preserves other indicators and EMA periods', () => {
    const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 110), createBarRow(120_000, 120)]);
    bars.rsis.set(bars.index, 50);
    bars.emas.getOrAdd(5).set(bars.index, 115);

    stepEma(bars, 3);

    expect(bars.rsis.at(bars.index)).toBe(50);
    expect(bars.emas.get(5)!.at(bars.index)).toBe(115);
    expect(bars.emas.get(3)!.at(bars.index)).toBe(110);
  });
});
