import { describe, expect, it } from '@jest/globals';
import { Bar, BarPrices, Bars, Indicator } from '@shared';
import { stepAtr } from '../../../src/patterns/indicators/atr';
import { createBars, createPrices, getValue } from '../../bar-helpers';

function createBarWithPrices(openTime: number, prices: BarPrices): Bar {
  return { openTime, prices, volume: 100, fundingRate: 0 };
}

function getAtr(bars: Bars, i: number): number | undefined {
  return getValue(bars.getIndicator(Indicator.Atr), i);
}

const HISTORICAL_PRICES: BarPrices[] = [
  { open: 10, high: 11, low: 9, close: 10 },
  { open: 10, high: 12, low: 10, close: 11 },
  { open: 11, high: 11, low: 8, close: 9 },
  { open: 9, high: 13, low: 9, close: 12 },
];

describe('stepAtr', () => {
  it('calculates ATR only for completed bars', () => {
    const bars: Bars = createBars();
    const EXPECTED_COMPLETED_ATR: (number | undefined)[] = [undefined, undefined, undefined, 2.5, 3.25];

    [...HISTORICAL_PRICES, createPrices(12)].forEach((prices, index) => {
      bars.add(createBarWithPrices(index * 60_000, prices));
      stepAtr(bars, 2);
      expect(getAtr(bars, bars.index - 1)).toBe(EXPECTED_COMPLETED_ATR[index]);
      expect(getAtr(bars, bars.index)).toBeUndefined();
    });

    expect(getAtr(bars, 2)).toBe(2.5);
  });

  it('ignores ongoing ticks and uses the full range once the bar has completed', () => {
    const bars: Bars = createBars(HISTORICAL_PRICES.slice(0, 3).map((prices, i) => createBarWithPrices(i * 60_000, prices)));
    bars.add(createBarWithPrices(180_000, createPrices(12)));

    for (const price of [12, 9, 13]) {
      bars.setPrices(bars.index, createPrices(price));
      stepAtr(bars, 2);
      expect(getAtr(bars, bars.index - 1)).toBe(2.5);
      expect(getAtr(bars, bars.index)).toBeUndefined();
    }

    bars.setPrices(bars.index, HISTORICAL_PRICES[3]);
    bars.add(createBarWithPrices(240_000, createPrices(10)));
    stepAtr(bars, 2);
    expect(getAtr(bars, bars.index - 1)).toBe(3.25);
    expect(getAtr(bars, bars.index)).toBeUndefined();
  });

  it('preserves other indicators of the completed bar', () => {
    const bars: Bars = createBars(HISTORICAL_PRICES.map((prices, i) => createBarWithPrices(i * 60_000, prices)));
    bars.getIndicator(Indicator.Ema, 3).set(2, 100);

    stepAtr(bars, 2);

    expect(bars.getIndicator(Indicator.Ema, 3).at(2)).toBe(100);
    expect(getAtr(bars, 2)).toBe(2.5);
  });
});
