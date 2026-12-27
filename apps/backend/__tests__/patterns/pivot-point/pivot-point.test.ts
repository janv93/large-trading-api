import { describe, expect, it } from '@jest/globals';
import { Bars, PivotPointSide, TrendLine, TrendLinePosition } from '@shared';
import { TrendLinesFromPivotPointsStepState } from '@interfaces';
import PivotTrendLineController from '../../../src/patterns/trend-line/pivot-trend-line';
import PivotPointController from '../../../src/patterns/pivot-point/pivot-point';
import { createBarRow, createBars, createPrices } from '../../bar-helpers';

describe('pivot window boundaries', () => {
  it.each([
    { space: 1, prices: [9, 10, 9], side: PivotPointSide.High },
    { space: 1, prices: [11, 10, 11], side: PivotPointSide.Low },
    { space: 1, prices: [9, 10, 11], side: undefined },
    { space: 1, prices: [11, 10, 9], side: undefined },
    { space: 2, prices: [8, 9, 10, 9, 8], side: PivotPointSide.High },
    { space: 2, prices: [12, 11, 10, 11, 12], side: PivotPointSide.Low },
    { space: 2, prices: [12, 9, 10, 9, 8], side: undefined },
    { space: 2, prices: [8, 9, 10, 9, 12], side: undefined },
    { space: 2, prices: [8, 11, 10, 11, 12], side: undefined },
    { space: 2, prices: [12, 11, 10, 11, 8], side: undefined },
    { space: 2, prices: [10, 9, 10, 9, 10], side: PivotPointSide.High },
    { space: 2, prices: [10, 11, 10, 11, 10], side: PivotPointSide.Low },
  ])('checks all $space neighbours on each side for $prices', ({ space, prices, side }) => {
    const controller = new PivotPointController();
    const bars: Bars = createBars(prices.map((price, i) => createBarRow(i * 60_000, price)));
    bars.add(bars.lengthAtIndex * 60_000, createPrices(100), 100);

    controller.stepPivotPoints(bars, space);

    expect(bars.pivotPoints.get(space)?.side).toBe(side);
  });
});

describe.each([
  { side: PivotPointSide.High, direction: 1 },
  { side: PivotPointSide.Low, direction: -1 },
])('completed right buffer for $side pivots', ({ side, direction }) => {
  it.each([false, true])('waits for the final buffer bar to complete, with crossing: %s', (crossed) => {
    const controller = new PivotPointController();
    const bars: Bars = createBars();
    const reflectPrice = (price: number): number => 10 + direction * (price - 10);

    const step = (): void => {
      controller.stepPivotPoints(bars, 1);
    };

    for (const price of [8, 10, 9, 11, 10]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      step();
    }

    expect(bars.pivotPoints.get(3)).toBeUndefined();
    const ticks: number[] = (crossed ? [10, 12, 10] : [10, 9, 10]).map(reflectPrice);

    for (const price of ticks) {
      bars.setPrices(4, createPrices(price));
      step();
      expect(bars.pivotPoints.get(3)).toBeUndefined();
    }

    bars.setPrices(4, { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! });
    bars.add(5 * 60_000, createPrices(reflectPrice(13)), 100);
    step();

    expect(bars.pivotPoints.get(3)?.side).toBe(crossed ? undefined : side);

    for (const tick of [0, 15, 8]) {
      const price: number = reflectPrice(tick);
      bars.setPrices(5, createPrices(price));
      step();
      expect(bars.pivotPoints.get(3)?.side).toBe(crossed ? undefined : side);
    }
  });

  it('connects newly confirmed pivots without waiting for another bar', () => {
    const controller = new PivotPointController();
    const trendLineController = new PivotTrendLineController();
    const state: TrendLinesFromPivotPointsStepState = {};
    const bars: Bars = createBars();
    const reflectPrice = (price: number): number => 10 + direction * (price - 10);

    const step = (): void => {
      controller.stepPivotPoints(bars, 1);
      trendLineController.stepTrendLines(bars, state, 1, 2, 2, false, false);
    };

    for (const price of [8, 10, 9, 11, 10]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
      step();
    }

    expect(bars.pivotPoints.get(3)).toBeUndefined();
    expect(state.confirmedTrendLines).toEqual([]);
    bars.add(5 * 60_000, createPrices(reflectPrice(12)), 100);
    step();

    expect(bars.pivotPoints.get(3)?.side).toBe(side);
    expect(state.confirmedTrendLines).toHaveLength(1);

    expect(state.confirmedTrendLines![0]).toMatchObject({
      startIndex: 1,
      endIndex: 3,
      position: side === PivotPointSide.High ? TrendLinePosition.Above : TrendLinePosition.Below,
    });

    expect(bars.trendLines.get(1)).toContain(state.confirmedTrendLines![0]);
  });

  it.each([false, true])('confirms the same lines live as in a backtest, with a buffer tick crossing: %s', (crossed) => {
    const reflectPrice = (price: number): number => 10 + direction * (price - 10);
    const bufferTicks: number[] = (crossed ? [9, 10.5, 9] : [9, 9.5, 9]).map(reflectPrice);
    const position: TrendLinePosition = side === PivotPointSide.High ? TrendLinePosition.Above : TrendLinePosition.Below;

    const run = (live: boolean): TrendLine[] => {
      const controller = new PivotPointController();
      const trendLineController = new PivotTrendLineController();
      const state: TrendLinesFromPivotPointsStepState = {};
      const bars: Bars = createBars();

      const step = (): void => {
        controller.stepPivotPoints(bars, 1);
        trendLineController.stepTrendLines(bars, state, 1, 8, 8, false, true);
      };

      for (const price of [9, 9, 10, 9, 9, 9, 9, 9, 9, 9, 10, 9]) {
        bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
        step();
      }

      bars.add(bars.lengthAtIndex * 60_000, createPrices(bufferTicks[0]), 100);

      if (live) {
        for (const price of bufferTicks) {
          bars.setPrices(12, createPrices(price));
          step();
        }
      }

      bars.setPrices(12, {
        open: bufferTicks[0],
        high: Math.max(...bufferTicks),
        low: Math.min(...bufferTicks),
        close: bufferTicks.at(-1)!,
      });

      if (!live) step();
      bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(9)), 100);
      step();

      return state.confirmedTrendLines!.filter((line) => line.startIndex === 2 && line.endIndex === 10 && line.position === position);
    };

    expect(run(false)).toHaveLength(crossed ? 0 : 1);
    expect(run(true)).toHaveLength(crossed ? 0 : 1);
  });

  it('does not recreate a line that a tick of the ongoing bar broke', () => {
    const reflectPrice = (price: number): number => 10 + direction * (price - 10);
    const ticks: number[] = [10.5, 9, 9].map(reflectPrice);
    const isLine = (line: TrendLine): boolean => line.startIndex === 2 && line.endIndex === 10;

    const run = (live: boolean): number[] => {
      const controller = new PivotPointController();
      const trendLineController = new PivotTrendLineController();
      const state: TrendLinesFromPivotPointsStepState = {};
      const bars: Bars = createBars();
      let breakthroughCount: number = 0;

      const step = (): void => {
        controller.stepPivotPoints(bars, 1);
        trendLineController.stepTrendLines(bars, state, 1, 8, 8, false, false);
        breakthroughCount += trendLineController.stepTrendLineBreakthroughs(bars, state, false).filter(isLine).length;
      };

      for (const price of [9, 9, 10, 9, 9, 9, 9, 9, 9, 9, 10, 9]) {
        bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
        step();
      }

      bars.add(bars.lengthAtIndex * 60_000, createPrices(ticks[0]), 100);

      if (live) {
        for (const price of ticks) {
          bars.setPrices(12, createPrices(price));
          step();
        }
      }

      bars.setPrices(12, { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! });
      if (!live) step();

      for (const price of [9, 11]) {
        bars.add(bars.lengthAtIndex * 60_000, createPrices(reflectPrice(price)), 100);
        step();
      }

      return [bars.trendLines.get(2)!.filter(isLine).length, state.confirmedTrendLines!.filter(isLine).length, breakthroughCount];
    };

    expect(run(false)).toEqual([1, 0, 1]);
    expect(run(true)).toEqual([1, 0, 1]);
  });
});
