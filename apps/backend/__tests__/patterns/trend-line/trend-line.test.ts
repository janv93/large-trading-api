import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Timeframe, TrendLine, TrendLinePosition } from '@shared';
import { TrendLineStepState } from '@interfaces';
import TrendLineController from '../../../src/patterns/trend-line/trend-line';

function createBar(index: number, price: number): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: index * 60_000 },
    prices: { open: price, high: price, low: price, close: price },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}

function setTickPrice(bars: Bar[], price: number): void {
  bars.at(-1)!.prices = { open: price, high: price, low: price, close: price };
}

it('keeps a confirmed line when its endpoint tick repeats despite floating-point error', () => {
  const controller = new TrendLineController();
  const state: TrendLineStepState = {};
  const bars: Bar[] = [];

  for (const price of [130, 123.36, 130, 130, 130, 130, 100]) {
    bars.push(createBar(bars.length, price));
    controller.stepTrendLines(bars, state, 5, 5, false, false);
  }

  const confirmedTrendLine: TrendLine = state.confirmedTrendLines!.find(
    (line) => line.startIndex === 1 && line.endIndex === 6 && line.position === TrendLinePosition.Below,
  )!;

  expect(confirmedTrendLine.function.getY(6)).toBeCloseTo(100);
  controller.stepTrendLines(bars, state, 5, 5, false, false);
  expect(state.confirmedTrendLines).toContain(confirmedTrendLine);
});

it('accepts a line through a bar that lies exactly on it despite floating-point error', () => {
  const controller = new TrendLineController();
  const state: TrendLineStepState = {};
  const bars: Bar[] = [];

  for (const price of [120, 100, 100.1, 100.2]) {
    bars.push(createBar(bars.length, price));
    controller.stepTrendLines(bars, state, 2, 2, false, false);
  }

  const line: TrendLine | undefined = state.confirmedTrendLines!.find(
    (line) => line.startIndex === 1 && line.endIndex === 3 && line.position === TrendLinePosition.Below,
  );

  expect(line).toBeDefined();
});

describe.each([
  { position: TrendLinePosition.Below, direction: 1 },
  { position: TrendLinePosition.Above, direction: -1 },
])('current-bar trend lines $position price', ({ position, direction }) => {
  const reflectPrice = (price: number): number => 110 + direction * (price - 110);

  it('replaces a line only on a crossing and keeps previous objects unchanged', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];

    for (const price of [120, 100, 110, 108, 107, 105, 102]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
    }

    const findCurrentLine = (): TrendLine | undefined =>
      state.confirmedTrendLines!.find((line) => line.startIndex === 1 && line.endIndex === 6 && line.position === position);

    const firstTrendLine: TrendLine = findCurrentLine()!;
    expect(firstTrendLine).toBeDefined();
    expect(firstTrendLine.function.getY(6)).toBeCloseTo(reflectPrice(102));

    for (const price of [102, 103, 104, 102]) {
      setTickPrice(bars, reflectPrice(price));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
      expect(findCurrentLine()).toBe(firstTrendLine);
      expect(firstTrendLine.function.getY(6)).toBeCloseTo(reflectPrice(102));
    }

    let previousTrendLine: TrendLine = firstTrendLine;

    for (const price of [99, 95]) {
      const previousFunction = previousTrendLine.function;
      const previousEndpoint: number = previousTrendLine.function.getY(6);
      setTickPrice(bars, reflectPrice(price));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
      const replacement: TrendLine = findCurrentLine()!;

      expect(replacement).toBeDefined();
      expect(replacement).not.toBe(previousTrendLine);
      expect(replacement.function.getY(1)).toBeCloseTo(reflectPrice(100));
      expect(replacement.function.getY(6)).toBeCloseTo(reflectPrice(price));
      expect(state.confirmedTrendLines).not.toContain(previousTrendLine);
      expect(bars[1].chart?.trendLines).not.toContain(previousTrendLine);
      expect(bars[1].chart?.trendLines).toContain(replacement);
      expect(bars[1].chart?.trendLines?.filter((line) => line.endIndex === 6 && line.position === position)).toHaveLength(1);
      expect(previousTrendLine.function).toBe(previousFunction);
      expect(previousTrendLine.function.getY(6)).toBe(previousEndpoint);
      previousTrendLine = replacement;
    }

    for (const price of [95, 99, 102]) {
      setTickPrice(bars, reflectPrice(price));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
      expect(findCurrentLine()).toBe(previousTrendLine);
      expect(previousTrendLine.function.getY(6)).toBeCloseTo(reflectPrice(95));
    }
  });

  it('removes the crossed line when its replacement fails left-buffer validation', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];

    for (const price of [104, 103, 100, 105, 106, 107, 108, 109, 109, 109, 109, 109, 110]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      controller.stepTrendLines(bars, state, 10, 10, false, false);
    }

    const originalTrendLine: TrendLine | undefined = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 2 && line.endIndex === 12 && line.position === position,
    );

    expect(originalTrendLine).toBeDefined();
    setTickPrice(bars, reflectPrice(60));
    controller.stepTrendLines(bars, state, 10, 10, false, false);

    expect(
      state.confirmedTrendLines!.filter((line) => line.startIndex === 2 && line.endIndex === 12 && line.position === position),
    ).toEqual([]);
    expect(bars[2].chart?.trendLines?.filter((line) => line.endIndex === 12 && line.position === position)).toEqual([]);
    expect(originalTrendLine!.function.getY(12)).toBeCloseTo(reflectPrice(110));
  });

  it.each([
    { dipIndex: 15, accepted: true },
    { dipIndex: 16, accepted: false },
  ])('checks the full left buffer before the start bar, dip at $dipIndex', ({ dipIndex, accepted }) => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];
    const prices: number[] = Array(41).fill(110);
    prices[dipIndex] = 90;
    prices[20] = 100;
    prices[40] = 100;

    for (const price of prices) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      controller.stepTrendLines(bars, state, 20, 20, false, false);
    }

    const line: TrendLine | undefined = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 20 && line.endIndex === 40 && line.position === position,
    );

    expect(line !== undefined).toBe(accepted);
  });

  it('rejects a line whose left buffer reaches before the first bar', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];

    for (const price of [120, 100, ...Array(39).fill(110), 102]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      controller.stepTrendLines(bars, state, 40, 40, false, false);
    }

    expect(state.confirmedTrendLines!.filter((line) => line.startIndex === 1 && line.position === position)).toEqual([]);
  });

  it.each([false, true])('treats a flat line as not against the trend, with the against-trend filter: %s', (againstTrend) => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];

    for (const price of [...Array(3).fill(110), 100, ...Array(9).fill(110), 100]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      controller.stepTrendLines(bars, state, 10, 10, againstTrend, false);
    }

    const line: TrendLine | undefined = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 3 && line.endIndex === 13 && line.position === position,
    );

    expect(line !== undefined).toBe(!againstTrend);
  });

  it('leaves completed lines fixed and reports their breakthrough only once', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];

    for (const price of [120, 100, 110, 108, 107, 105, 102]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
    }

    const completedTrendLine: TrendLine = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 1 && line.endIndex === 6 && line.position === position,
    )!;

    expect(completedTrendLine).toBeDefined();
    const breakthroughPrice: number = completedTrendLine.function.getY(7);
    bars.push(createBar(7, reflectPrice(99)));
    controller.stepTrendLines(bars, state, 5, 5, false, false);

    expect(state.confirmedTrendLines).toContain(completedTrendLine);
    expect(completedTrendLine.function.getY(6)).toBeCloseTo(reflectPrice(102));
    expect(controller.stepTrendLineBreakthroughs(bars, state, false)).toContain(completedTrendLine);
    expect(completedTrendLine.breakThroughIndex).toBe(7);

    for (const price of [103, 98, 104]) {
      setTickPrice(bars, reflectPrice(price));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
      expect(controller.stepTrendLineBreakthroughs(bars, state, false)).not.toContain(completedTrendLine);
      expect(bars[7].chart?.trendLineBreakthroughs).toContain(completedTrendLine);
      expect(bars[7].chart?.trendLineBreakthroughs?.filter((line) => line === completedTrendLine)).toHaveLength(1);
      expect(bars[1].chart?.trendLines).toContain(completedTrendLine);
      expect(completedTrendLine.function.getY(7)).toBe(breakthroughPrice);
    }
  });

  it('moves a pending line with the endpoint ticks and drops it once a buffer tick crosses it', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];
    const matchesLine = (line: TrendLine): boolean => line.startIndex === 9 && line.endIndex === 49 && line.position === position;
    const step = (): void => controller.stepTrendLines(bars, state, 40, 40, false, true);

    for (const price of [...Array(9).fill(120), 100, ...Array(39).fill(110), 102]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      step();
    }

    expect(state.pendingTrendLines!.filter(matchesLine).map((line) => line.function.getY(49))).toEqual([reflectPrice(102)]);

    for (const [price, lowestPrice] of [
      [99, 99],
      [104, 99],
      [95, 95],
      [102, 95],
    ]) {
      setTickPrice(bars, reflectPrice(price));
      step();
      const matchingPendingTrendLines: TrendLine[] = state.pendingTrendLines!.filter(matchesLine);
      expect(matchingPendingTrendLines).toHaveLength(1);
      expect(matchingPendingTrendLines[0].function.getY(49)).toBeCloseTo(reflectPrice(lowestPrice));
      expect(state.confirmedTrendLines!.filter(matchesLine)).toEqual([]);
    }

    const ticks: number[] = [102, 99, 104, 95, 102].map(reflectPrice);
    bars.at(-1)!.prices = { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! };
    bars.push(createBar(bars.length, reflectPrice(104)));
    step();

    const pendingTrendLine: TrendLine = state.pendingTrendLines!.find(matchesLine)!;
    expect(pendingTrendLine.function.getY(49)).toBeCloseTo(reflectPrice(95));

    for (const price of [100, 96]) {
      setTickPrice(bars, reflectPrice(price));
      step();
      expect(state.pendingTrendLines!.filter(matchesLine)).toEqual([pendingTrendLine]);
    }

    for (const price of [90, 96]) {
      setTickPrice(bars, reflectPrice(price));
      step();
      expect(state.pendingTrendLines!.filter(matchesLine)).toEqual([]);
      expect(state.confirmedTrendLines!.filter(matchesLine)).toEqual([]);
    }
  });

  it('confirms a zero-length-buffer line on the live endpoint and does not revive a broken line', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bar[] = [];
    const matchesLine = (line: TrendLine): boolean => line.startIndex === 1 && line.endIndex === 3 && line.position === position;
    const step = (): void => controller.stepTrendLines(bars, state, 2, 2, false, true);

    for (const price of [120, 100, 110, 102]) {
      bars.push(createBar(bars.length, reflectPrice(price)));
      step();
    }

    expect(state.confirmedTrendLines!.filter(matchesLine).map((line) => line.function.getY(3))).toEqual([reflectPrice(102)]);

    for (const price of [104, 101]) {
      setTickPrice(bars, reflectPrice(price));
      step();
    }

    const confirmedTrendLine: TrendLine = state.confirmedTrendLines!.find(matchesLine)!;
    expect(state.confirmedTrendLines!.filter(matchesLine)).toEqual([confirmedTrendLine]);
    expect(confirmedTrendLine.function.getY(3)).toBeCloseTo(reflectPrice(101));
    expect(bars[1].chart?.trendLines?.filter(matchesLine)).toEqual([confirmedTrendLine]);
    expect(state.pendingTrendLines).toEqual([]);

    bars.push(createBar(bars.length, reflectPrice(99)));
    step();
    expect(controller.stepTrendLineBreakthroughs(bars, state, true)).toContain(confirmedTrendLine);

    for (const price of [104, 99, 104, 99]) {
      setTickPrice(bars, reflectPrice(price));
      step();
      expect(controller.stepTrendLineBreakthroughs(bars, state, true)).toEqual([]);
      expect(state.confirmedTrendLines!.filter(matchesLine)).toEqual([]);
      expect(state.pendingTrendLines).toEqual([]);
      expect(bars[1].chart?.trendLines?.filter(matchesLine)).toEqual([confirmedTrendLine]);
      expect(bars[4].chart?.trendLineBreakthroughs?.filter(matchesLine)).toEqual([confirmedTrendLine]);
    }
  });

  it.each([false, true])(
    'confirms a pending line after its buffer completes unless a buffer tick crossed it, with crossing: %s',
    (lateCrossing) => {
      const controller = new TrendLineController();
      const state: TrendLineStepState = {};
      const bars: Bar[] = [];

      const step = (): TrendLine[] => {
        controller.stepTrendLines(bars, state, 40, 200, true, true);
        return controller.stepTrendLineBreakthroughs(bars, state, true);
      };

      for (const price of [...Array(9).fill(120), 100, ...Array(39).fill(110), 102, 104]) {
        bars.push(createBar(bars.length, reflectPrice(price)));
        step();
      }

      const pendingTrendLine: TrendLine = state.pendingTrendLines!.find(
        (line) => line.startIndex === 9 && line.endIndex === 49 && line.position === position,
      )!;

      expect(pendingTrendLine).toBeDefined();

      for (let i = 0; i < 7; i++) {
        bars.push(createBar(bars.length, reflectPrice(104)));
        expect(step()).not.toContain(pendingTrendLine);
        expect(state.pendingTrendLines).toContain(pendingTrendLine);
        expect(state.confirmedTrendLines).not.toContain(pendingTrendLine);
        expect(bars[9].chart?.trendLines ?? []).not.toContain(pendingTrendLine);
      }

      const ticks: number[] = (lateCrossing ? [104, 99, 104] : [104, 105, 104]).map(reflectPrice);

      let crossed: boolean = false;

      for (const price of ticks) {
        setTickPrice(bars, price);
        crossed ||= price === reflectPrice(99);
        expect(step()).not.toContain(pendingTrendLine);
        expect(state.pendingTrendLines!.includes(pendingTrendLine)).toBe(!crossed);
        expect(state.confirmedTrendLines).not.toContain(pendingTrendLine);
        expect(bars[9].chart?.trendLines ?? []).not.toContain(pendingTrendLine);
      }

      bars.at(-1)!.prices = { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! };
      bars.push(createBar(bars.length, reflectPrice(99)));
      const breakthroughs: TrendLine[] = step();
      expect(breakthroughs.includes(pendingTrendLine)).toBe(!lateCrossing);
      expect(pendingTrendLine.breakThroughIndex).toBe(lateCrossing ? undefined : 58);
      expect(bars[9].chart?.trendLines?.includes(pendingTrendLine) ?? false).toBe(!lateCrossing);
      expect(state.pendingTrendLines).not.toContain(pendingTrendLine);
      expect(step()).not.toContain(pendingTrendLine);
      expect(bars[58].chart?.trendLineBreakthroughs?.filter((line) => line === pendingTrendLine) ?? []).toHaveLength(lateCrossing ? 0 : 1);
    },
  );
});
