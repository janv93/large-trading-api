import { describe, expect, it } from '@jest/globals';
import { BarPrices, Bars, LinearFunction, TrendLine, TrendLinePosition } from '@shared';
import { TrendLineStepState } from '@interfaces';
import TrendLineController from '../../../src/patterns/trend-line/trend-line';
import { createBars, createPrices } from '../../bar-helpers';

function setTickPrice(bars: Bars, price: number): void {
  bars.setPrices(bars.index, createPrices(price));
}

it('keeps a confirmed line when its endpoint tick repeats despite floating-point error', () => {
  const controller = new TrendLineController();
  const state: TrendLineStepState = {};
  const bars: Bars = createBars();

  for (const price of [130, 123.36, 130, 130, 130, 130, 100]) {
    bars.add(bars.lengthAtIndex * 60_000, createPrices(price), 100);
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
  const bars: Bars = createBars();

  for (const price of [120, 100, 100.1, 100.2]) {
    bars.add(bars.lengthAtIndex * 60_000, createPrices(price), 100);
    controller.stepTrendLines(bars, state, 2, 2, false, false);
  }

  const line: TrendLine | undefined = state.confirmedTrendLines!.find(
    (line) => line.startIndex === 1 && line.endIndex === 3 && line.position === TrendLinePosition.Below,
  );

  expect(line).toBeDefined();
});

it.each([
  { position: TrendLinePosition.Below, direction: 1 },
  { position: TrendLinePosition.Above, direction: -1 },
])('rejects lines $position price that a bar crosses by a tiny amount', ({ position, direction }) => {
  const controller = new TrendLineController();
  const state: TrendLineStepState = {};
  const bars: Bars = createBars();
  const offsets: number[] = Array(241).fill(5);
  offsets.splice(40, 3, -2.01, -2, -1.99);
  offsets[240] = 0;

  for (const offset of offsets) {
    bars.add(bars.lengthAtIndex * 60_000, createPrices(75_000 + direction * offset), 100);
    controller.stepTrendLines(bars, state, 40, 200, false, false);
  }

  const lastBarLines: TrendLine[] = state.confirmedTrendLines!.filter((line) => line.endIndex === 240 && line.position === position);
  expect(lastBarLines.map((line) => line.startIndex)).toEqual([42]);
});

it.each([false, true])('finds exactly the lines that no bar crosses, with ticks: %s', (hasTicks) => {
  const MIN_LENGTH = 5;
  const MAX_LENGTH = 20;
  const controller = new TrendLineController();
  const state: TrendLineStepState = {};
  const bars: Bars = createBars();

  for (let i = 0; i < 200; i++) {
    const close: number = 100 + 10 * Math.sin(i / 9) + 4 * Math.sin(i * 1.7);
    const open: number = close + 2 * Math.sin(i * 2.3);
    const high: number = Math.max(open, close) + 1 + Math.sin(i * 3.1);
    const low: number = Math.min(open, close) - 1 - Math.sin(i * 4.3);
    const barPrices: BarPrices = { open, high, low, close };
    const steps: BarPrices[] = hasTicks ? [open, (open + high) / 2, high, close, low, close].map(createPrices) : [barPrices];
    bars.add(i * 60_000, steps[0], 100);

    for (const prices of steps) {
      bars.setPrices(i, prices);
      controller.stepTrendLines(bars, state, MIN_LENGTH, MAX_LENGTH, false, false);
    }

    bars.setPrices(i, barPrices);
  }

  const isCrossed = (startIndex: number, endIndex: number, position: TrendLinePosition): boolean => {
    const isBelow: boolean = position === TrendLinePosition.Below;
    const prices: number[] = (isBelow ? bars.lowPrices : bars.highPrices).slice(0, endIndex + 1);
    const line = new LinearFunction(startIndex, prices[startIndex], endIndex, prices[endIndex]);
    const firstIndex: number = startIndex - Math.round((endIndex - startIndex) * 0.2);
    if (firstIndex < 0) return true;

    return prices.some((price, i) => {
      if (i < firstIndex || i === startIndex || i === endIndex) return false;
      return isBelow ? price < line.getY(i) : price > line.getY(i);
    });
  };

  const expectedLines: string[] = [];

  for (let endIndex = MIN_LENGTH; endIndex < 200; endIndex++) {
    for (let startIndex = Math.max(0, endIndex - MAX_LENGTH); startIndex <= endIndex - MIN_LENGTH; startIndex++) {
      for (const position of [TrendLinePosition.Below, TrendLinePosition.Above]) {
        if (!isCrossed(startIndex, endIndex, position)) expectedLines.push(`${startIndex}-${endIndex} ${position}`);
      }
    }
  }

  const lines: string[] = state.confirmedTrendLines!.map((line) => `${line.startIndex}-${line.endIndex} ${line.position}`);
  expect(lines.length).toBeGreaterThan(50);
  expect(lines.sort()).toEqual(expectedLines.sort());
});

describe.each([
  { position: TrendLinePosition.Below, direction: 1 },
  { position: TrendLinePosition.Above, direction: -1 },
])('current-bar trend lines $position price', ({ position, direction }) => {
  const reflectPrice = (price: number): number => 110 + direction * (price - 110);

  it.each([
    { wickPrice: 90, crossed: true },
    { wickPrice: 130, crossed: false },
  ])('finds a line only when no bar in between crosses it, with a wick to $wickPrice', ({ wickPrice, crossed }) => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();
    const barPrices: BarPrices[] = [120, 100, 110, 110, 110, 110, 102].map((price) => createPrices(reflectPrice(price)));
    barPrices[2].high = Math.max(110, reflectPrice(wickPrice));
    barPrices[2].low = Math.min(110, reflectPrice(wickPrice));

    for (const prices of barPrices) {
      bars.add(bars.lengthAtIndex * 60_000, prices, 100);
      controller.stepTrendLines(bars, state, 5, 5, false, false);
    }

    const line: TrendLine | undefined = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 1 && line.endIndex === 6 && line.position === position,
    );

    expect(line !== undefined).toBe(!crossed);
  });

  it('replaces a line only on a crossing and keeps previous objects unchanged', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();

    for (const price of [120, 100, 110, 108, 107, 105, 102]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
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
      expect(bars.trendLines.get(1)).not.toContain(previousTrendLine);
      expect(bars.trendLines.get(1)).toContain(replacement);
      expect(bars.trendLines.get(1)?.filter((line) => line.endIndex === 6 && line.position === position)).toHaveLength(1);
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

  it('removes the crossed line for good when its replacement fails left-buffer validation', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();

    for (const price of [104, 103, 100, 105, 106, 107, 108, 109, 109, 109, 109, 109, 110]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      controller.stepTrendLines(bars, state, 10, 10, false, false);
    }

    const originalTrendLine: TrendLine | undefined = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 2 && line.endIndex === 12 && line.position === position,
    );

    expect(originalTrendLine).toBeDefined();

    for (const price of [60, 110]) {
      setTickPrice(bars, reflectPrice(price));
      controller.stepTrendLines(bars, state, 10, 10, false, false);

      expect(
        state.confirmedTrendLines!.filter((line) => line.startIndex === 2 && line.endIndex === 12 && line.position === position),
      ).toEqual([]);
      expect(bars.trendLines.get(2)?.filter((line) => line.endIndex === 12 && line.position === position)).toEqual([]);
    }

    expect(originalTrendLine!.function.getY(12)).toBeCloseTo(reflectPrice(110));
  });

  it.each([
    { dipIndex: 15, accepted: true },
    { dipIndex: 16, accepted: false },
  ])('checks the full left buffer before the start bar, dip at $dipIndex', ({ dipIndex, accepted }) => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();
    const prices: number[] = Array(41).fill(110);
    prices[dipIndex] = 90;
    prices[20] = 100;
    prices[40] = 100;

    for (const price of prices) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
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
    const bars: Bars = createBars();

    for (const price of [120, 100, ...Array(39).fill(110), 102]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      controller.stepTrendLines(bars, state, 40, 40, false, false);
    }

    expect(state.confirmedTrendLines!.filter((line) => line.startIndex === 1 && line.position === position)).toEqual([]);
  });

  it.each([false, true])('treats a flat line as not against the trend, with the against-trend filter: %s', (againstTrend) => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();

    for (const price of [...Array(3).fill(110), 100, ...Array(9).fill(110), 100]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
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
    const bars: Bars = createBars();

    for (const price of [120, 100, 110, 108, 107, 105, 102]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      controller.stepTrendLines(bars, state, 5, 5, false, false);
    }

    const completedTrendLine: TrendLine = state.confirmedTrendLines!.find(
      (line) => line.startIndex === 1 && line.endIndex === 6 && line.position === position,
    )!;

    expect(completedTrendLine).toBeDefined();
    const breakthroughPrice: number = completedTrendLine.function.getY(7);
    bars.add(7 * 60_000, createPrices(reflectPrice(99)), 100);
    controller.stepTrendLines(bars, state, 5, 5, false, false);

    expect(state.confirmedTrendLines).toContain(completedTrendLine);
    expect(completedTrendLine.function.getY(6)).toBeCloseTo(reflectPrice(102));
    const brokenTrendLine: TrendLine = controller
      .stepTrendLineBreakthroughs(bars, state, false)
      .find((line) => line.startIndex === 1 && line.endIndex === 6 && line.position === position)!;

    expect(brokenTrendLine).toEqual({ ...completedTrendLine, breakThroughIndex: 7 });
    expect(completedTrendLine.breakThroughIndex).toBeUndefined();

    for (const price of [103, 98, 104]) {
      setTickPrice(bars, reflectPrice(price));
      controller.stepTrendLines(bars, state, 5, 5, false, false);
      expect(controller.stepTrendLineBreakthroughs(bars, state, false)).not.toContainEqual(brokenTrendLine);
      expect(bars.trendLineBreakthroughs.get(7)).toContain(brokenTrendLine);
      expect(bars.trendLineBreakthroughs.get(7)?.filter((line) => line.startIndex === 1 && line.endIndex === 6)).toEqual([brokenTrendLine]);
      expect(bars.trendLines.get(1)).toContain(brokenTrendLine);
      expect(bars.trendLines.get(1)).not.toContain(completedTrendLine);
      expect(brokenTrendLine.function.getY(7)).toBe(breakthroughPrice);
    }
  });

  it.each([false, true])('keeps a line only once when more ticks arrive at the same price, with right buffer: %s', (rightBuffer) => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();
    const step = (): void => controller.stepTrendLines(bars, state, 5, 5, false, rightBuffer);

    for (const price of [120, 100, 110, 108, 107, 105, 102]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      step();
    }

    step();

    const trendLines: TrendLine[] = rightBuffer ? state.pendingTrendLines! : state.confirmedTrendLines!;
    expect(trendLines.filter((line) => line.startIndex === 1 && line.position === position)).toHaveLength(1);
  });

  it('keeps every breakthrough when a bar crosses several lines', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();

    for (const price of [120, 100, 110, 108, 107, 105, 102, 80]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      controller.stepTrendLines(bars, state, 2, 5, false, false);
    }

    const breakthroughs: TrendLine[] = controller.stepTrendLineBreakthroughs(bars, state, false);

    expect(breakthroughs.length).toBeGreaterThan(1);
    expect(bars.trendLineBreakthroughs.get(7)).toEqual(breakthroughs);
  });

  it('moves a pending line with the endpoint ticks and drops it once a buffer tick crosses it', () => {
    const controller = new TrendLineController();
    const state: TrendLineStepState = {};
    const bars: Bars = createBars();
    const matchesLine = (line: TrendLine): boolean => line.startIndex === 9 && line.endIndex === 49 && line.position === position;
    const step = (): void => controller.stepTrendLines(bars, state, 40, 40, false, true);

    for (const price of [...Array(9).fill(120), 100, ...Array(39).fill(110), 102]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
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
    bars.setPrices(bars.index, { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! });
    bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(104)), 100);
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
    const bars: Bars = createBars();
    const matchesLine = (line: TrendLine): boolean => line.startIndex === 1 && line.endIndex === 3 && line.position === position;
    const step = (): void => controller.stepTrendLines(bars, state, 2, 2, false, true);

    for (const price of [120, 100, 110, 102]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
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
    expect(bars.trendLines.get(1)?.filter(matchesLine)).toEqual([confirmedTrendLine]);
    expect(state.pendingTrendLines).toEqual([]);

    bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(99)), 100);
    step();
    const brokenTrendLine: TrendLine = { ...confirmedTrendLine, breakThroughIndex: 4 };
    expect(controller.stepTrendLineBreakthroughs(bars, state, true)).toContainEqual(brokenTrendLine);

    for (const price of [104, 99, 104, 99]) {
      setTickPrice(bars, reflectPrice(price));
      step();
      expect(controller.stepTrendLineBreakthroughs(bars, state, true)).toEqual([]);
      expect(state.confirmedTrendLines!.filter(matchesLine)).toEqual([]);
      expect(state.pendingTrendLines).toEqual([]);
      expect(bars.trendLines.get(1)?.filter(matchesLine)).toEqual([brokenTrendLine]);
      expect(bars.trendLineBreakthroughs.get(4)?.filter(matchesLine)).toEqual([brokenTrendLine]);
    }
  });

  it.each([false, true])(
    'confirms a pending line after its buffer completes unless a buffer tick crossed it, with crossing: %s',
    (lateCrossing) => {
      const controller = new TrendLineController();
      const state: TrendLineStepState = {};
      const bars: Bars = createBars();

      const step = (): TrendLine[] => {
        controller.stepTrendLines(bars, state, 40, 200, true, true);
        return controller.stepTrendLineBreakthroughs(bars, state, true);
      };

      for (const price of [...Array(9).fill(120), 100, ...Array(39).fill(110), 102, 104]) {
        bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
        step();
      }

      const pendingTrendLine: TrendLine = state.pendingTrendLines!.find(
        (line) => line.startIndex === 9 && line.endIndex === 49 && line.position === position,
      )!;

      expect(pendingTrendLine).toBeDefined();

      for (let i = 0; i < 7; i++) {
        bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(104)), 100);
        expect(step()).not.toContain(pendingTrendLine);
        expect(state.pendingTrendLines).toContain(pendingTrendLine);
        expect(state.confirmedTrendLines).not.toContain(pendingTrendLine);
        expect(bars.trendLines.get(9) ?? []).not.toContain(pendingTrendLine);
      }

      const ticks: number[] = (lateCrossing ? [104, 99, 104] : [104, 105, 104]).map(reflectPrice);

      let crossed: boolean = false;

      for (const price of ticks) {
        setTickPrice(bars, price);
        crossed ||= price === reflectPrice(99);
        expect(step()).not.toContain(pendingTrendLine);
        expect(state.pendingTrendLines!.includes(pendingTrendLine)).toBe(!crossed);
        expect(state.confirmedTrendLines).not.toContain(pendingTrendLine);
        expect(bars.trendLines.get(9) ?? []).not.toContain(pendingTrendLine);
      }

      bars.setPrices(bars.index, { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! });
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(99)), 100);
      const matchesLine = (line: TrendLine): boolean => line.startIndex === 9 && line.endIndex === 49 && line.position === position;
      const expectedBreakthroughs: TrendLine[] = lateCrossing ? [] : [{ ...pendingTrendLine, breakThroughIndex: 58 }];
      expect(step().filter(matchesLine)).toEqual(expectedBreakthroughs);
      expect(bars.trendLines.get(9)?.filter(matchesLine) ?? []).toEqual(expectedBreakthroughs);
      expect(state.pendingTrendLines!.filter(matchesLine)).toEqual([]);
      expect(step().filter(matchesLine)).toEqual([]);
      expect(bars.trendLineBreakthroughs.get(58)?.filter(matchesLine) ?? []).toEqual(expectedBreakthroughs);
    },
  );
});
