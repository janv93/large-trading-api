import { describe, expect, it } from '@jest/globals';
import { Bars, LinearFunction, Slope, TrendLine, TrendLinePosition } from '@shared';
import { TrendLineStepState } from '@interfaces';
import RsiDivergenceController from '../../../src/patterns/trend-line/rsi-divergence';
import { createBarRow, createBars, createPrices } from '../../bar-helpers';

function createTrendLine(startIndex: number, endIndex: number): TrendLine {
  return {
    function: new LinearFunction(startIndex, 100, endIndex, 100),
    startIndex,
    endIndex,
    length: endIndex - startIndex,
    slope: Slope.Descending,
    position: TrendLinePosition.Below,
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
