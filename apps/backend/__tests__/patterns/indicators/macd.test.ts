import { describe, expect, it } from '@jest/globals';
import { Bars, NumberColumn } from '@shared';
import { stepMacd } from '../../../src/patterns/indicators/macd';
import { createBars, createPrices } from '../../bar-helpers';

function stepLegacyEma(values: number[], state: any, period: number): number | undefined {
  const index: number = values.length - 1;
  if (index < period - 1) return undefined;

  if (state.currentEma === undefined) {
    state.currentEma = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  } else {
    const smoothingFactor: number = 2 / (period + 1);
    state.currentEma = (values[index] - state.currentEma) * smoothingFactor + state.currentEma;
  }

  return state.currentEma;
}

function calculateLegacyMacd(prices: number[], fast: number, slow: number, signal: number): (Record<string, number> | undefined)[] {
  const fastEma = {};
  const slowEma = {};
  const signalEma = {};
  const closesBuffer: number[] = [];
  const macdLineBuffer: number[] = [];

  return prices.map((price) => {
    closesBuffer.push(price);
    const fastEmaValue: number | undefined = stepLegacyEma(closesBuffer, fastEma, fast);
    const slowEmaValue: number | undefined = stepLegacyEma(closesBuffer, slowEma, slow);
    if (fastEmaValue === undefined || slowEmaValue === undefined) return undefined;

    const macdLine: number = fastEmaValue - slowEmaValue;
    macdLineBuffer.push(macdLine);
    const signalValue: number | undefined = stepLegacyEma(macdLineBuffer, signalEma, signal);
    if (signalValue === undefined) return undefined;

    return { macdLine, signal: signalValue, histogram: macdLine - signalValue };
  });
}

function getMacd(bars: Bars, i: number): Record<string, number> | undefined {
  const macdLines: NumberColumn = bars.macdLines;
  if (!macdLines.has(i)) return undefined;
  const signals: NumberColumn = bars.macdSignals;
  const histograms: NumberColumn = bars.macdHistograms;
  return { macdLine: macdLines.at(i), signal: signals.at(i), histogram: histograms.at(i) };
}

describe('stepMacd', () => {
  it.each([
    { fast: 12, slow: 26, signal: 9 },
    { fast: 26, slow: 12, signal: 9 },
    { fast: 2, slow: 3, signal: 2 },
    { fast: 5, slow: 5, signal: 3 },
    { fast: 1, slow: 3, signal: 1 },
    { fast: 3, slow: 1, signal: 4 },
    { fast: 1, slow: 1, signal: 1 },
  ])('exactly matches the old MACD and warm-up for $fast/$slow/$signal', ({ fast, slow, signal }) => {
    const PRICE_PATHS: number[][] = [
      Array.from({ length: 100 }, () => 100),
      Array.from({ length: 100 }, (_value, i) => i),
      Array.from({ length: 100 }, (_value, i) => 100 - i),
      Array.from({ length: 100 }, (_value, i) => 100 + i / 10 + Math.sin(i / 3) * 4 + (i % 7) / 10),
    ];

    for (const prices of PRICE_PATHS) {
      const expected: (Record<string, number> | undefined)[] = calculateLegacyMacd(prices, fast, slow, signal);
      const bars: Bars = createBars();
      const actual: (Record<string, number> | undefined)[] = [];

      prices.forEach((price, index) => {
        bars.add(index * 60_000, createPrices(price), 100);
        stepMacd(bars, fast, slow, signal);
        actual.push(getMacd(bars, bars.index));
      });

      expect(actual).toEqual(expected);
      expect(actual.findIndex((value) => value !== undefined)).toBe(Math.max(fast, slow) + signal - 2);
    }
  });

  it.each([
    { fast: 12, slow: 26, signal: 9 },
    { fast: 26, slow: 12, signal: 9 },
    { fast: 2, slow: 3, signal: 2 },
    { fast: 5, slow: 5, signal: 3 },
    { fast: 1, slow: 3, signal: 1 },
    { fast: 3, slow: 1, signal: 4 },
    { fast: 1, slow: 1, signal: 1 },
  ])('corrects consecutive frozen bars without advancing the $fast/$slow/$signal warm-up early', ({ fast, slow, signal }) => {
    const PRICES: number[] = Array.from({ length: 60 }, (_value, i) => 100 + i / 10 + Math.sin(i / 3) * 4);
    const expected: (Record<string, number> | undefined)[] = calculateLegacyMacd(PRICES, fast, slow, signal);
    const bars: Bars = createBars();

    PRICES.forEach((close, index) => {
      bars.add(index * 60_000, createPrices(close + 5), 100);
      stepMacd(bars, fast, slow, signal);
      const recalculatedMacd: Record<string, number> | undefined = getMacd(bars, index - 1);

      for (const price of [close + 5, close + 5, close - 3, close + 5]) {
        bars.closePrices.set(bars.index, price);
        stepMacd(bars, fast, slow, signal);
        expect(getMacd(bars, index - 1)).toEqual(recalculatedMacd);
        expect(getMacd(bars, bars.index)).toEqual(calculateLegacyMacd([...PRICES.slice(0, index), price], fast, slow, signal).at(-1));

        if (index > 0) {
          expect(getMacd(bars, bars.index - 1)).toEqual(expected[index - 1]);
        }
      }

      bars.closePrices.set(bars.index, close);
    });
  });

  it.each([
    { fast: 1, slow: 2.5 },
    { fast: 2.5, slow: 1 },
  ])('starts the signal with the first bars that have both EMAs for $fast/$slow', ({ fast, slow }) => {
    const bars: Bars = createBars();

    [10, 20, 40, 80, 50].forEach((price, i) => {
      bars.add(i * 60_000, createPrices(price), 100);
      stepMacd(bars, fast, slow, 2.5);
    });

    const macdLines: number[] = [2, 3].map((i) => bars.emas.get(fast)!.at(i) - bars.emas.get(slow)!.at(i));
    expect(getMacd(bars, 3)).toBeUndefined();
    expect(getMacd(bars, 4)?.signal).toBe((macdLines[0] + macdLines[1]) / 2);
  });

  it('does not finish the fast and slow warm-up by counting repeated ticks as bars', () => {
    const bars: Bars = createBars();

    [100, 102].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      stepMacd(bars, 2, 3, 1);
      expect(getMacd(bars, bars.index)).toBeUndefined();
    });

    for (const price of [102, 103, 104]) {
      bars.closePrices.set(bars.index, price);
      stepMacd(bars, 2, 3, 1);
      expect(getMacd(bars, bars.index)).toBeUndefined();
    }

    expect(bars.getIndices().every((i) => getMacd(bars, i) === undefined)).toBe(true);
  });

  it('calculates the MACD line from completed-bar EMAs on every tick', () => {
    const bars: Bars = createBars();

    [100, 102, 101].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      stepMacd(bars, 2, 3, 1);
    });

    bars.add(180_000, createPrices(104), 100);
    const PRICES: number[] = [104, 104, 101, 110];
    const EXPECTED: number[] = [0.5, 0.5, 0, 1.5];

    PRICES.forEach((price, index) => {
      bars.closePrices.set(bars.index, price);
      stepMacd(bars, 2, 3, 1);
      expect(getMacd(bars, bars.index)?.macdLine).toBe(EXPECTED[index]);
      expect(getMacd(bars, bars.index - 1)?.macdLine).toBe(0);
    });

    bars.add(240_000, createPrices(110), 100);
    stepMacd(bars, 2, 3, 1);
    expect(getMacd(bars, bars.index)?.macdLine).toBe(1.25);
  });

  it('does not finish the signal warm-up by counting repeated ticks as MACD bars', () => {
    const bars: Bars = createBars();

    [100, 102, 101].forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      stepMacd(bars, 2, 3, 3);
      expect(getMacd(bars, bars.index)).toBeUndefined();
    });

    for (const price of [101, 103, 100, 101]) {
      bars.closePrices.set(bars.index, price);
      stepMacd(bars, 2, 3, 3);
      expect(getMacd(bars, bars.index)).toBeUndefined();
    }

    bars.add(180_000, createPrices(104), 100);
    stepMacd(bars, 2, 3, 3);
    expect(getMacd(bars, bars.index)).toBeUndefined();

    bars.add(240_000, createPrices(101), 100);
    stepMacd(bars, 2, 3, 3);
    expect(getMacd(bars, bars.index)).toEqual(calculateLegacyMacd([100, 102, 101, 104, 101], 2, 3, 3).at(-1));
  });

  it('recalculates the signal seed on each tick of the first signal bar', () => {
    const COMPLETED_PRICES: number[] = [100, 102, 101, 104];
    const bars: Bars = createBars();

    COMPLETED_PRICES.forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      stepMacd(bars, 2, 3, 3);
      expect(getMacd(bars, bars.index)).toBeUndefined();
    });

    bars.add(240_000, createPrices(105), 100);

    for (const price of [105, 105, 100, 106]) {
      bars.closePrices.set(bars.index, price);
      stepMacd(bars, 2, 3, 3);
      expect(getMacd(bars, bars.index)).toEqual(calculateLegacyMacd([...COMPLETED_PRICES, price], 2, 3, 3).at(-1));
    }

    bars.add(300_000, createPrices(108), 100);
    stepMacd(bars, 2, 3, 3);
    expect(getMacd(bars, bars.index)).toEqual(calculateLegacyMacd([...COMPLETED_PRICES, 106, 108], 2, 3, 3).at(-1));
  });

  it('uses the previous completed signal for every tick after warm-up', () => {
    const COMPLETED_PRICES: number[] = [100, 102, 101, 104, 105];
    const expectedHistory: (Record<string, number> | undefined)[] = calculateLegacyMacd(COMPLETED_PRICES, 2, 3, 2);
    const bars: Bars = createBars();

    COMPLETED_PRICES.forEach((price, index) => {
      bars.add(index * 60_000, createPrices(price), 100);
      stepMacd(bars, 2, 3, 2);
    });

    bars.add(300_000, createPrices(101), 100);

    for (const price of [101, 101, 110, 103]) {
      bars.closePrices.set(bars.index, price);
      stepMacd(bars, 2, 3, 2);
      expect(getMacd(bars, bars.index)).toEqual(calculateLegacyMacd([...COMPLETED_PRICES, price], 2, 3, 2).at(-1));
      expect(getMacd(bars, bars.index - 1)).toEqual(expectedHistory.at(-1));
    }

    bars.add(360_000, createPrices(100), 100);
    stepMacd(bars, 2, 3, 2);
    expect(getMacd(bars, bars.index)).toEqual(calculateLegacyMacd([...COMPLETED_PRICES, 103, 100], 2, 3, 2).at(-1));
  });
});
