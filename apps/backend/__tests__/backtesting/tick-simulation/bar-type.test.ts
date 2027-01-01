import { describe, expect, it } from '@jest/globals';
import { BarPrices, Bars } from '@shared';
import { BAR_TYPES, calcUsualBarHeight, getBarType, getNextSmallerBarType } from '../../../src/backtesting/tick-simulation/bar-type';
import { createBars } from '../../bar-helpers';

const USUAL_BAR_HEIGHT = 10;
const FIFTHS: number[] = [0.1, 0.3, 0.5, 0.7, 0.9];
const HEIGHTS: number[] = [5, 9, 12, 16, 20, 30, 50];

function createBarsWithPrices(prices: BarPrices[]): Bars {
  return createBars(prices.map((barPrices, i) => ({ openTime: i * 60_000, prices: barPrices, volume: 100, fundingRate: 0 })));
}

function createBar(openShare: number, closeShare: number, height: number): BarPrices {
  return { open: 100 + openShare * height, high: 100 + height, low: 100, close: 100 + closeShare * height };
}

function createPastBar(open: number): BarPrices {
  return { open, high: open + USUAL_BAR_HEIGHT, low: open, close: open };
}

function getTypeAfterPastBars(pastOpens: number[], bar: BarPrices): string {
  return getBarType(createBarsWithPrices([...pastOpens.map(createPastBar), bar]), pastOpens.length);
}

function getTypeOfBar(bar: BarPrices): string {
  return getTypeAfterPastBars([bar.open], bar);
}

describe('getBarType', () => {
  it('tells apart in which fifth of the bar it opens and closes', () => {
    const barTypes: string[] = FIFTHS.flatMap((openShare) => FIFTHS.map((closeShare) => getTypeOfBar(createBar(openShare, closeShare, 5))));
    expect(new Set(barTypes).size).toBe(25);
    expect(getTypeOfBar(createBar(0, 1, 5))).toBe(getTypeOfBar(createBar(0.19, 0.81, 5)));
  });

  it.each([
    { height: 7.4, sameHeight: 1, otherHeight: 7.6 },
    { height: 7.6, sameHeight: 10.9, otherHeight: 11.1 },
    { height: 11.1, sameHeight: 13.9, otherHeight: 10.9 },
    { height: 14.1, sameHeight: 17.9, otherHeight: 13.9 },
    { height: 18.1, sameHeight: 23.9, otherHeight: 17.9 },
    { height: 24.1, sameHeight: 34.9, otherHeight: 23.9 },
    { height: 35.1, sameHeight: 500, otherHeight: 34.9 },
  ])('compares a height of $height with the usual height', ({ height, sameHeight, otherHeight }) => {
    const barType: string = getTypeOfBar(createBar(0, 1, height));
    expect(getTypeOfBar(createBar(0, 1, sameHeight))).toBe(barType);
    expect(getTypeOfBar(createBar(0, 1, otherHeight))).not.toBe(barType);
  });

  it('tells apart whether the price fell, went sideways or rose during the 10 bars before', () => {
    const getTypeAfter = (firstOpen: number): string => {
      const opensBetween: number[] = Array.from({ length: 9 }, (_value, i) => 1000 * (i + 1));
      return getTypeAfterPastBars([1, firstOpen, ...opensBetween], createBar(0, 1, 5));
    };

    const [fallen, sideways, risen]: string[] = [109, 100, 91].map(getTypeAfter);
    expect(new Set([fallen, sideways, risen]).size).toBe(3);
    expect([500, 108, 92, 20].map(getTypeAfter)).toEqual([fallen, sideways, sideways, risen]);
  });

  it('gives every combination its own type', () => {
    const barTypes: string[] = [];

    for (const openShare of FIFTHS) {
      for (const closeShare of FIFTHS) {
        for (const height of HEIGHTS) {
          const bar: BarPrices = createBar(openShare, closeShare, height);
          for (const pastPriceChange of [-20, 0, 20]) barTypes.push(getTypeAfterPastBars([bar.open - pastPriceChange], bar));
        }
      }
    }

    expect(barTypes).toEqual(BAR_TYPES);
    expect(new Set(barTypes).size).toBe(525);
  });

  it('does not depend on later bars', () => {
    const bars: Bars = createBarsWithPrices([createBar(0, 1, 5), createBar(1, 0, 20), createBar(0, 1, 80)]);
    const barTypes: string[] = [0, 1].map((i) => getBarType(bars, i));
    bars.restart();

    for (const barType of barTypes) {
      bars.next();
      expect(getBarType(bars, bars.index)).toBe(barType);
    }
  });
});

describe('getNextSmallerBarType', () => {
  it('only changes the height', () => {
    const [smallestBarType, ...tallerBarTypes]: string[] = HEIGHTS.map((height) => getTypeOfBar(createBar(0.3, 0.9, height)));
    expect(tallerBarTypes.map(getNextSmallerBarType)).toEqual([smallestBarType, ...tallerBarTypes.slice(0, -1)]);
  });
});

describe('calcUsualBarHeight', () => {
  const getUsualBarHeights = (heights: number[]): number[] => {
    const bars: Bars = createBarsWithPrices(heights.map((height) => createBar(0, 0, height)));
    return bars.getIndices().map((i) => calcUsualBarHeight(bars, i));
  };

  it('averages the 10 bars before a bar without the bar itself, which a strategy cannot know yet', () => {
    expect(getUsualBarHeights([100, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 500]).at(-1)).toBeCloseTo(5.5);
  });

  it('averages the bars there are at the start', () => {
    expect(getUsualBarHeights([4, 2, 6, 1])).toEqual([4, 4, 3, 4]);
  });

  it('takes the height of the bar itself as long as nothing has moved before', () => {
    expect(getUsualBarHeights([0, 0, 6, 1])).toEqual([0, 0, 6, 2]);
  });
});
