import { describe, expect, it } from '@jest/globals';
import { Bars, LinearFunction, RsiDivergenceData, Slope, TrendLine, TrendLinePosition } from '@shared';
import { TrendLineStepState } from '@interfaces';
import RsiDivergenceController from '../../../src/patterns/trend-line/rsi-divergence';
import { createBarRow, createBars, createPrices } from '../../bar-helpers';

function createTrendLine(
  startIndex: number,
  endIndex: number,
  startPrice: number = 100,
  endPrice: number = 100,
  position: TrendLinePosition = TrendLinePosition.Below,
): TrendLine {
  return {
    function: new LinearFunction(startIndex, startPrice, endIndex, endPrice),
    startIndex,
    endIndex,
    length: endIndex - startIndex,
    slope: endPrice > startPrice ? Slope.Ascending : Slope.Descending,
    position,
  };
}

describe('stepRsiDivergence', () => {
  const controller = new RsiDivergenceController();

  it('keeps unsuccessful lines throughout the current bar and removes them on the next bar', () => {
    const bars: Bars = createBars(Array.from({ length: 6 }, (_, i) => createBarRow(i * 60_000, 100)));
    const firstLine: TrendLine = createTrendLine(0, 5);
    const secondLine: TrendLine = createTrendLine(1, 5);
    bars.trendLines.set(0, [firstLine]);
    bars.trendLines.set(1, [secondLine]);
    const state: TrendLineStepState = { confirmedTrendLines: [firstLine, secondLine] };

    for (let i = 0; i < 3; i++) {
      expect(controller.stepRsiDivergence(bars, state, 0.5)).toBeUndefined();
      expect(state.confirmedTrendLines).toEqual([firstLine, secondLine]);
      expect(bars.trendLines.get(0)).toEqual([firstLine]);
      expect(bars.trendLines.get(1)).toEqual([secondLine]);
    }

    bars.add(360_000, createPrices(100), 100);
    const currentLine: TrendLine = createTrendLine(0, 6);
    state.confirmedTrendLines!.push(currentLine);
    bars.trendLines.set(0, [...bars.trendLines.get(0)!, currentLine]);

    for (let i = 0; i < 2; i++) {
      expect(controller.stepRsiDivergence(bars, state, 0.5)).toBeUndefined();
      expect(state.confirmedTrendLines).toEqual([currentLine]);
      expect(bars.trendLines.get(0)).toEqual([currentLine]);
      expect(bars.trendLines.get(1)).toEqual([]);
    }
  });

  it('removes only unsuccessful lines when the previous bar also has a recorded divergence', () => {
    const bars: Bars = createBars(Array.from({ length: 6 }, (_, i) => createBarRow(i * 60_000, 100)));
    const acceptedLine: TrendLine = createTrendLine(0, 5);
    const rejectedLine: TrendLine = createTrendLine(1, 5);
    bars.trendLines.set(0, [acceptedLine]);
    bars.trendLines.set(1, [rejectedLine]);
    bars.rsiDivergences.set(5, { regular: 1, originTrendLines: [acceptedLine] });
    const state: TrendLineStepState = { confirmedTrendLines: [acceptedLine, rejectedLine] };

    expect(controller.stepRsiDivergence(bars, state, 0.5)).toBeUndefined();
    expect(state.confirmedTrendLines).toEqual([acceptedLine, rejectedLine]);

    bars.add(360_000, createPrices(100), 100);
    expect(controller.stepRsiDivergence(bars, state, 0.5)).toBeUndefined();
    expect(state.confirmedTrendLines).toEqual([acceptedLine]);
    expect(bars.trendLines.get(0)).toEqual([acceptedLine]);
    expect(bars.trendLines.get(1)).toEqual([]);
    expect(bars.rsiDivergences.get(5)).toEqual({ regular: 1, originTrendLines: [acceptedLine] });
  });

  it('forgets a line with a divergence once it can no longer break through and leaves it on the chart', () => {
    const bars: Bars = createBars(Array.from({ length: 6 }, (_, i) => createBarRow(i * 60_000, 100)));
    const trendLine: TrendLine = createTrendLine(0, 5);
    bars.trendLines.set(0, [trendLine]);
    bars.rsiDivergences.set(5, { regular: 1, originTrendLines: [trendLine] });
    const state: TrendLineStepState = { confirmedTrendLines: [trendLine] };

    for (let i = 6; i <= 11; i++) {
      bars.add(i * 60_000, createPrices(100), 100);
      controller.stepRsiDivergence(bars, state, 0.5);
      expect(state.confirmedTrendLines).toEqual(i <= 10 ? [trendLine] : []);
      expect(bars.trendLines.get(0)).toEqual([trendLine]);
    }
  });

  it('keeps a line that was confirmed after its last bar until it can no longer break through', () => {
    const bars: Bars = createBars(Array.from({ length: 6 }, (_, i) => createBarRow(i * 60_000, 100)));
    const trendLine: TrendLine = createTrendLine(0, 3);
    bars.trendLines.set(0, [trendLine]);
    const state: TrendLineStepState = { confirmedTrendLines: [trendLine] };

    for (let i = 6; i <= 7; i++) {
      bars.add(i * 60_000, createPrices(100), 100);
      controller.stepRsiDivergence(bars, state, 0.5);
      expect(state.confirmedTrendLines).toEqual(i === 6 ? [trendLine] : []);
      expect(bars.trendLines.get(0)).toEqual([trendLine]);
    }
  });

  describe.each([
    { position: TrendLinePosition.Below, direction: 1 },
    { position: TrendLinePosition.Above, direction: -1 },
  ])('at a line $position price', ({ position, direction }) => {
    const reflectPrice = (price: number): number => 100 + direction * (price - 100);

    function findRsiDivergence(closes: number[], startPrice: number, endPrice: number, minStrength: number): RsiDivergenceData | undefined {
      const bars: Bars = createBars(closes.map((close, i) => createBarRow(i * 60_000, reflectPrice(close))));
      const trendLine: TrendLine = createTrendLine(4, 12, reflectPrice(startPrice), reflectPrice(endPrice), position);
      const rsiDivergence: RsiDivergenceData | undefined = controller.stepRsiDivergence(
        bars,
        { confirmedTrendLines: [trendLine] },
        minStrength,
      );

      expect(bars.rsiDivergences.get(12)).toEqual(rsiDivergence);
      if (rsiDivergence) expect(rsiDivergence.originTrendLines).toEqual([trendLine]);
      return rsiDivergence;
    }

    it.each([
      {
        name: 'regular divergence with a barely strong enough RSI',
        closes: [100, 96, 90, 86, 82, 84, 81, 78, 78, 75, 71, 67, 64],
        startPrice: 82,
        endPrice: 64,
        minStrength: 0.15,
        regular: 1.1472202252,
        hidden: 0,
      },
      {
        name: 'regular divergence with a barely strong enough price',
        closes: [100, 95, 95, 90, 86, 90, 87, 91, 85, 87, 91, 87, 84],
        startPrice: 86,
        endPrice: 84,
        minStrength: 0.17,
        regular: 0.786616701,
        hidden: 0,
      },
      {
        name: 'hidden divergence',
        closes: [100, 102, 105, 107, 112, 110, 107, 113, 112, 111, 107, 107, 107],
        startPrice: 104,
        endPrice: 106,
        minStrength: 0.24,
        regular: 0,
        hidden: 1.178737177,
      },
    ])('finds a $name', ({ closes, startPrice, endPrice, minStrength, regular, hidden }) => {
      const rsiDivergence: RsiDivergenceData = findRsiDivergence(closes, startPrice, endPrice, minStrength)!;
      expect(rsiDivergence.regular ?? 0).toBeCloseTo(direction * regular, 9);
      expect(rsiDivergence.hidden ?? 0).toBeCloseTo(direction * hidden, 9);
    });

    it.each([
      {
        reason: 'the RSI changes too little',
        closes: [100, 96, 90, 86, 82, 84, 81, 78, 78, 75, 71, 67, 64],
        startPrice: 82,
        endPrice: 64,
        minStrength: 0.16,
      },
      {
        reason: 'the price changes too little',
        closes: [100, 95, 95, 90, 86, 90, 87, 91, 85, 87, 91, 87, 84],
        startPrice: 86,
        endPrice: 84,
        minStrength: 0.18,
      },
      {
        reason: 'price and RSI go in the same direction',
        closes: [100, 96, 90, 86, 82, 84, 87, 86, 90, 93, 92, 96, 99],
        startPrice: 82,
        endPrice: 99,
        minStrength: 0,
      },
      {
        reason: 'the RSI crosses its own line',
        closes: [100, 96, 90, 86, 82, 80, 78, 75, 73, 70, 68, 63, 64],
        startPrice: 82,
        endPrice: 64,
        minStrength: 0,
      },
      {
        reason: 'the price always changes by the same amount',
        closes: [90, 93, 91, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88],
        startPrice: 88,
        endPrice: 96,
        minStrength: 0,
      },
      {
        reason: 'the RSI never changes',
        closes: [100, 98, 95, 93, 92, 89, 87, 86, 82, 81, 78, 77, 75],
        startPrice: 74,
        endPrice: 75,
        minStrength: 0,
      },
    ])('finds no divergence when $reason', ({ closes, startPrice, endPrice, minStrength }) => {
      expect(findRsiDivergence(closes, startPrice, endPrice, minStrength)).toBeUndefined();
    });
  });

  it('does not reprocess a retained origin trend line', () => {
    const originTrendLine: TrendLine = {
      function: new LinearFunction(0, 10, 1, 12),
      startIndex: 0,
      endIndex: 1,
      length: 1,
      slope: Slope.Ascending,
      position: TrendLinePosition.Below,
    };

    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11)]);
    bars.trendLines.set(0, [originTrendLine]);

    bars.rsiDivergences.set(1, { regular: 1, originTrendLines: [originTrendLine] });

    const state: TrendLineStepState = { confirmedTrendLines: [originTrendLine] };

    expect(controller.stepRsiDivergence(bars, state, 0.5)).toBeUndefined();
    expect(state.confirmedTrendLines?.[0]).toBe(originTrendLine);
    expect(bars.trendLines.get(0)?.[0]).toBe(originTrendLine);
  });
});
