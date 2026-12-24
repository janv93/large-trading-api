import { describe, expect, it } from '@jest/globals';
import { Bars, Indicator } from '@shared';
import { RsiAverages } from '@interfaces';
import { stepRsi } from '../../../src/patterns/indicators/rsi';
import { createBar, createBars, getValue } from '../../bar-helpers';

function getRsi(bars: Bars, i: number): number | undefined {
  return getValue(bars.getIndicator(Indicator.Rsi), i);
}

function getAverages(bars: Bars, i: number): RsiAverages {
  return { avgGain: bars.getIndicator(Indicator.AverageGain).at(i), avgLoss: bars.getIndicator(Indicator.AverageLoss).at(i) };
}

describe('stepRsi', () => {
  it('waits for the initial price changes and preserves historical RSI values', () => {
    const bars: Bars = createBars();
    const PRICES: number[] = [100, 102, 101, 103, 102];
    const EXPECTED: (number | undefined)[] = [undefined, undefined, 66.6666666667, 85.7142857143, 54.5454545455];

    PRICES.forEach((price, index) => {
      bars.add(createBar(index * 60_000, price));
      stepRsi(bars, 2);

      if (EXPECTED[index] === undefined) {
        expect(getRsi(bars, bars.index)).toBeUndefined();
      } else {
        expect(getRsi(bars, bars.index)).toBeCloseTo(EXPECTED[index], 6);
      }
    });

    expect(getRsi(bars, 2)).toBeCloseTo(EXPECTED[2]!, 6);
    expect(getRsi(bars, 3)).toBeCloseTo(EXPECTED[3]!, 6);
  });

  it('recalculates the initial averages while their last bar is ongoing', () => {
    const bars: Bars = createBars([createBar(0, 100), createBar(60_000, 102), createBar(120_000, 101)]);
    stepRsi(bars, 2);
    expect(getRsi(bars, bars.index)).toBeCloseTo(66.6666666667, 6);
    expect(getAverages(bars, bars.index)).toEqual({ avgGain: 1, avgLoss: 0.5 });

    bars.closePrices.set(bars.index, 100);
    stepRsi(bars, 2);
    expect(getRsi(bars, bars.index)).toBe(50);
    expect(getAverages(bars, bars.index)).toEqual({ avgGain: 1, avgLoss: 1 });

    stepRsi(bars, 2);
    expect(getRsi(bars, bars.index)).toBe(50);
    expect(getAverages(bars, bars.index)).toEqual({ avgGain: 1, avgLoss: 1 });
  });

  it('uses the previous completed averages for each tick and advances only with a new bar', () => {
    const bars: Bars = createBars([createBar(0, 100), createBar(60_000, 102), createBar(120_000, 101)]);
    stepRsi(bars, 2);
    bars.add(createBar(180_000, 103));

    const PRICES: number[] = [103, 103, 100, 104];
    const EXPECTED: number[] = [85.7142857143, 85.7142857143, 40, 88.8888888889];

    PRICES.forEach((price, index) => {
      bars.closePrices.set(bars.index, price);
      stepRsi(bars, 2);
      expect(getRsi(bars, bars.index)).toBeCloseTo(EXPECTED[index], 6);
      expect(getRsi(bars, bars.index - 1)).toBeCloseTo(66.6666666667, 6);
      expect(getAverages(bars, bars.index - 1)).toEqual({ avgGain: 1, avgLoss: 0.5 });
    });

    bars.add(createBar(240_000, 103));
    stepRsi(bars, 2);
    expect(getRsi(bars, bars.index)).toBeCloseTo(61.5384615385, 6);
    expect(getAverages(bars, bars.index)).toEqual({ avgGain: 1, avgLoss: 0.625 });
    expect(getRsi(bars, bars.index - 1)).toBeCloseTo(88.8888888889, 6);
    expect(getAverages(bars, bars.index - 1)).toEqual({ avgGain: 2, avgLoss: 0.25 });
  });

  it.each([
    {
      period: 1,
      prices: [100],
      completedRsi: { value: 100, avgGain: 10, avgLoss: 0 },
      currentRsi: { value: 0, avgGain: 0, avgLoss: 1 },
    },
    {
      period: 2,
      prices: [100, 102],
      completedRsi: { value: 100, avgGain: 5, avgLoss: 0 },
      currentRsi: { value: 83.3333333333, avgGain: 2.5, avgLoss: 0.5 },
    },
    {
      period: 2,
      prices: [100, 102, 101],
      completedRsi: { value: 95.2380952381, avgGain: 5, avgLoss: 0.25 },
      currentRsi: { value: 80, avgGain: 2.5, avgLoss: 0.625 },
    },
  ])('corrects frozen RSI averages with period $period after $prices', ({ period, prices, completedRsi, currentRsi }) => {
    const bars: Bars = createBars();

    prices.forEach((price, index) => {
      bars.add(createBar(index * 60_000, price));
      stepRsi(bars, period);
    });

    bars.add(createBar(prices.length * 60_000, 90));
    stepRsi(bars, period);
    expect(getRsi(bars, bars.index)).not.toBeCloseTo(completedRsi.value, 6);

    bars.closePrices.set(bars.index, 110);
    bars.add(createBar((prices.length + 1) * 60_000, 109));
    stepRsi(bars, period);
    const recalculatedRsi: number | undefined = getRsi(bars, bars.index - 1);

    for (let i = 0; i < 3; i++) {
      stepRsi(bars, period);
      expect(getRsi(bars, bars.index - 1)).toBe(recalculatedRsi);
      expect(getRsi(bars, bars.index - 1)).toBeCloseTo(completedRsi.value, 6);
      expect(getAverages(bars, bars.index - 1)).toEqual({ avgGain: completedRsi.avgGain, avgLoss: completedRsi.avgLoss });
      expect(getRsi(bars, bars.index)).toBeCloseTo(currentRsi.value, 6);
      expect(getAverages(bars, bars.index)).toEqual({ avgGain: currentRsi.avgGain, avgLoss: currentRsi.avgLoss });
    }
  });

  it.each([
    { prices: [100, 101, 102], expected: 100 },
    { prices: [100, 99, 98], expected: 0 },
    { prices: [100, 100, 100], expected: 100 },
  ])('preserves boundary values and other indicators for $prices', ({ prices, expected }) => {
    const bars: Bars = createBars(prices.map((price, i) => createBar(i * 60_000, price)));
    bars.getIndicator(Indicator.Ema, 3).set(bars.index, 100);
    bars.getIndicator(Indicator.Atr).set(bars.index, 2);

    stepRsi(bars, 2);

    expect(getRsi(bars, bars.index)).toBe(expected);
    expect(bars.getIndicator(Indicator.Ema, 3).at(bars.index)).toBe(100);
    expect(bars.getIndicator(Indicator.Atr).at(bars.index)).toBe(2);
  });
});
