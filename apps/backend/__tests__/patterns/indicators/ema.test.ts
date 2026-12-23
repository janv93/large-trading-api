import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Timeframe, getPeriodValue } from '@shared';
import { stepEma } from '../../../src/patterns/indicators/ema';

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

describe('stepEma', () => {
  it('waits for the initial period and preserves historical EMA values', () => {
    const bars: Bar[] = [];
    const PRICES: number[] = [100, 104, 102, 110, 106];
    const EXPECTED: (number | undefined)[] = [undefined, undefined, 102, 106, 106];

    PRICES.forEach((price, index) => {
      bars.push(createBar(index * 60_000, price));
      stepEma(bars, 3);
      expect(getPeriodValue(bars.at(-1)!.indicators?.ema, 3)).toBe(EXPECTED[index]);
    });

    expect(bars.map((b) => getPeriodValue(b.indicators?.ema, 3))).toEqual(EXPECTED);
  });

  it('recalculates the initial average while its last bar is ongoing', () => {
    const bars: Bar[] = [createBar(0, 100), createBar(60_000, 100), createBar(120_000, 110)];
    stepEma(bars, 3);
    expect(getPeriodValue(bars.at(-1)!.indicators?.ema, 3)).toBeCloseTo(310 / 3);

    bars.at(-1)!.prices.close = 120;
    stepEma(bars, 3);
    expect(getPeriodValue(bars.at(-1)!.indicators?.ema, 3)).toBeCloseTo(320 / 3);
  });

  it('uses the previous completed EMA for every tick and advances only with a new bar', () => {
    const bars: Bar[] = [createBar(0, 100), createBar(60_000, 100), createBar(120_000, 100)];
    stepEma(bars, 3);
    bars.push(createBar(180_000, 110));

    const PRICES: number[] = [110, 110, 90, 120];
    const EXPECTED: number[] = [105, 105, 95, 110];

    PRICES.forEach((price, index) => {
      bars.at(-1)!.prices.close = price;
      stepEma(bars, 3);
      expect(getPeriodValue(bars.at(-1)!.indicators?.ema, 3)).toBe(EXPECTED[index]);
      expect(getPeriodValue(bars.at(-2)!.indicators?.ema, 3)).toBe(100);
    });

    bars.push(createBar(240_000, 130));
    stepEma(bars, 3);
    expect(getPeriodValue(bars.at(-1)!.indicators?.ema, 3)).toBe(120);
    expect(getPeriodValue(bars.at(-2)!.indicators?.ema, 3)).toBe(110);
  });

  it.each([
    { period: 1, warmup: 0, completedEma: 130, currentEma: 140 },
    { period: 3, warmup: 2, completedEma: 110, currentEma: 125 },
    { period: 3, warmup: 5, completedEma: 115, currentEma: 127.5 },
  ])('corrects a frozen EMA with period $period after $warmup warm-up bars', ({ period, warmup, completedEma, currentEma }) => {
    const bars: Bar[] = [];

    for (let i = 0; i < warmup; i++) {
      bars.push(createBar(i * 60_000, 100));
      stepEma(bars, period);
    }

    bars.push(createBar(warmup * 60_000, 110));
    stepEma(bars, period);
    expect(getPeriodValue(bars.at(-1)!.indicators?.ema, period)).not.toBe(completedEma);

    bars.at(-1)!.prices.close = 130;
    bars.push(createBar((warmup + 1) * 60_000, 140));
    bars.at(-1)!.indicators = { ema: [{ period: 99, value: 100 }] };
    stepEma(bars, period);
    const completedIndicators = bars.at(-2)!.indicators;

    for (let i = 0; i < 3; i++) {
      stepEma(bars, period);
      expect(bars.at(-2)!.indicators).toBe(completedIndicators);
      expect(getPeriodValue(bars.at(-2)!.indicators?.ema, period)).toBeCloseTo(completedEma);
      expect(getPeriodValue(bars.at(-1)!.indicators?.ema, period)).toBeCloseTo(currentEma);
    }

    bars.at(-1)!.prices.close = 160;
    stepEma(bars, period);
    expect(bars.at(-2)!.indicators).toBe(completedIndicators);
    expect(getPeriodValue(bars.at(-2)!.indicators?.ema, period)).toBeCloseTo(completedEma);
    expect(getPeriodValue(bars.at(-1)!.indicators?.ema, period)).toBeCloseTo(currentEma + 40 / (period + 1));
  });

  it('recognizes zero as an already calculated EMA', () => {
    const bars: Bar[] = [createBar(0, 100)];
    stepEma(bars, 1);
    bars.push(createBar(60_000, 0));
    stepEma(bars, 1);
    const completedIndicators = bars[0].indicators;

    stepEma(bars, 1);

    expect(bars[0].indicators).toBe(completedIndicators);
    expect(getPeriodValue(bars[1].indicators?.ema, 1)).toBe(0);
  });

  it('preserves other indicators and EMA periods', () => {
    const bars: Bar[] = [createBar(0, 100), createBar(60_000, 110), createBar(120_000, 120)];
    bars.at(-1)!.indicators = { rsi: { value: 50, avgGain: 1, avgLoss: 1 }, ema: [{ period: 5, value: 115 }] };

    stepEma(bars, 3);

    expect(bars.at(-1)!.indicators).toEqual({
      rsi: { value: 50, avgGain: 1, avgLoss: 1 },
      ema: [
        { period: 5, value: 115 },
        { period: 3, value: 110 },
      ],
    });
  });
});
