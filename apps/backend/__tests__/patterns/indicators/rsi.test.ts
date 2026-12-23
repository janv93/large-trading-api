import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';
import { stepRsi } from '../../../src/patterns/indicators/rsi';

function createBar(openTime: number, price: number): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: openTime },
    prices: { open: price, high: price, low: price, close: price },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}

describe('stepRsi', () => {
  it('waits for the initial price changes and preserves historical RSI values', () => {
    const bars: Bar[] = [];
    const PRICES: number[] = [100, 102, 101, 103, 102];
    const EXPECTED: (number | undefined)[] = [undefined, undefined, 66.6666666667, 85.7142857143, 54.5454545455];

    PRICES.forEach((price, index) => {
      bars.push(createBar(index * 60_000, price));
      stepRsi(bars, 2);

      if (EXPECTED[index] === undefined) {
        expect(bars.at(-1)!.indicators?.rsi).toBeUndefined();
      } else {
        expect(bars.at(-1)!.indicators?.rsi?.value).toBeCloseTo(EXPECTED[index], 6);
      }
    });

    expect(bars[2].indicators?.rsi?.value).toBeCloseTo(EXPECTED[2]!, 6);
    expect(bars[3].indicators?.rsi?.value).toBeCloseTo(EXPECTED[3]!, 6);
  });

  it('recalculates the initial averages while their last bar is ongoing', () => {
    const bars: Bar[] = [createBar(0, 100), createBar(60_000, 102), createBar(120_000, 101)];
    stepRsi(bars, 2);
    expect(bars.at(-1)!.indicators?.rsi?.value).toBeCloseTo(66.6666666667, 6);
    expect(bars.at(-1)!.indicators?.rsi).toMatchObject({ avgGain: 1, avgLoss: 0.5 });

    bars.at(-1)!.prices.close = 100;
    stepRsi(bars, 2);
    expect(bars.at(-1)!.indicators?.rsi).toEqual({ value: 50, avgGain: 1, avgLoss: 1 });

    stepRsi(bars, 2);
    expect(bars.at(-1)!.indicators?.rsi).toEqual({ value: 50, avgGain: 1, avgLoss: 1 });
  });

  it('uses the previous completed averages for each tick and advances only with a new bar', () => {
    const bars: Bar[] = [createBar(0, 100), createBar(60_000, 102), createBar(120_000, 101)];
    stepRsi(bars, 2);
    bars.push(createBar(180_000, 103));

    const PRICES: number[] = [103, 103, 100, 104];
    const EXPECTED: number[] = [85.7142857143, 85.7142857143, 40, 88.8888888889];

    PRICES.forEach((price, index) => {
      bars.at(-1)!.prices.close = price;
      stepRsi(bars, 2);
      expect(bars.at(-1)!.indicators?.rsi?.value).toBeCloseTo(EXPECTED[index], 6);
      expect(bars.at(-2)!.indicators?.rsi?.value).toBeCloseTo(66.6666666667, 6);
      expect(bars.at(-2)!.indicators?.rsi).toMatchObject({ avgGain: 1, avgLoss: 0.5 });
    });

    bars.push(createBar(240_000, 103));
    stepRsi(bars, 2);
    expect(bars.at(-1)!.indicators?.rsi?.value).toBeCloseTo(61.5384615385, 6);
    expect(bars.at(-1)!.indicators?.rsi).toMatchObject({ avgGain: 1, avgLoss: 0.625 });
    expect(bars.at(-2)!.indicators?.rsi?.value).toBeCloseTo(88.8888888889, 6);
    expect(bars.at(-2)!.indicators?.rsi).toMatchObject({ avgGain: 2, avgLoss: 0.25 });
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
    const bars: Bar[] = [];

    prices.forEach((price, index) => {
      bars.push(createBar(index * 60_000, price));
      stepRsi(bars, period);
    });

    bars.push(createBar(prices.length * 60_000, 90));
    stepRsi(bars, period);
    expect(bars.at(-1)!.indicators?.rsi?.value).not.toBeCloseTo(completedRsi.value, 6);

    bars.at(-1)!.prices.close = 110;
    bars.push(createBar((prices.length + 1) * 60_000, 109));
    stepRsi(bars, period);
    const completedIndicators = bars.at(-2)!.indicators;

    for (let i = 0; i < 3; i++) {
      stepRsi(bars, period);
      expect(bars.at(-2)!.indicators).toBe(completedIndicators);
      expect(bars.at(-2)!.indicators?.rsi?.value).toBeCloseTo(completedRsi.value, 6);
      expect(bars.at(-2)!.indicators?.rsi).toMatchObject({ avgGain: completedRsi.avgGain, avgLoss: completedRsi.avgLoss });
      expect(bars.at(-1)!.indicators?.rsi?.value).toBeCloseTo(currentRsi.value, 6);
      expect(bars.at(-1)!.indicators?.rsi).toMatchObject({ avgGain: currentRsi.avgGain, avgLoss: currentRsi.avgLoss });
    }
  });

  it.each([
    { prices: [100, 101, 102], expected: 100 },
    { prices: [100, 99, 98], expected: 0 },
    { prices: [100, 100, 100], expected: 100 },
  ])('preserves boundary values and other indicators for $prices', ({ prices, expected }) => {
    const bars: Bar[] = prices.map((price, i) => createBar(i * 60_000, price));
    bars.at(-1)!.indicators = { ema: [{ period: 3, value: 100 }], atr: 2 };

    stepRsi(bars, 2);

    expect(bars.at(-1)!.indicators).toMatchObject({ ema: [{ period: 3, value: 100 }], atr: 2, rsi: { value: expected } });
  });
});
