import { describe, expect, it } from '@jest/globals';
import { Timeframe } from '@shared';
import { BAR_TYPES } from '../../../src/backtesting/tick-simulation/bar-type';
import { getTickPatterns } from '../../../src/backtesting/tick-simulation/tick-patterns';

const LONGEST_TIMEFRAMES: Timeframe[] = [Timeframe._1Month, Timeframe._3Months, Timeframe._6Months];

describe('getTickPatterns', () => {
  it.each(Object.values(Timeframe))('has 10 to 50 patterns for every type of bar in %s', (timeframe) => {
    const tickPatterns = getTickPatterns(timeframe);
    const patternCounts: number[] = Object.values(tickPatterns).map((patterns) => patterns.length);
    expect(Object.keys(tickPatterns).sort()).toEqual([...BAR_TYPES].sort());
    expect(Math.min(...patternCounts)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...patternCounts)).toBe(50);
  });

  it.each(Object.values(Timeframe))('has only whole percents of the bar height in %s', (timeframe) => {
    const percents: number[] = Object.values(getTickPatterns(timeframe)).flat(2);
    expect(percents.filter((percent) => !Number.isInteger(percent) || percent < 0 || percent > 100)).toEqual([]);
  });

  it.each(Object.values(Timeframe))('touches the low and the high of the bar in every pattern in %s', (timeframe) => {
    const patterns: number[][] = Object.values(getTickPatterns(timeframe)).flat();
    expect(patterns.filter((pattern) => !pattern.includes(0) || !pattern.includes(100))).toEqual([]);
  });

  it.each(Object.values(Timeframe))('has 10 to 80 ticks per type of bar on average in %s', (timeframe) => {
    const OPEN_AND_CLOSE_TICK_COUNT = 2;
    const patterns: number[][] = Object.values(getTickPatterns(timeframe)).flat();
    const averageTickCount: number = patterns.flat().length / patterns.length + OPEN_AND_CLOSE_TICK_COUNT;
    expect(averageTickCount).toBeGreaterThan(10);
    expect(averageTickCount).toBeLessThan(80);
  });

  it.each(Object.values(Timeframe))('has no patterns that only zigzag between the same prices in %s', (timeframe) => {
    const zigzagPatterns: number[][] = Object.values(getTickPatterns(timeframe))
      .flat()
      .filter((pattern) => pattern.filter((percent, i) => percent === pattern[i - 2]).length > Math.max(5, pattern.length / 2));
    expect(zigzagPatterns).toEqual([]);
  });

  it.each(Object.values(Timeframe))('has no long pattern more than twice per type of bar in %s', (timeframe) => {
    const MIN_LONG_PATTERN_LENGTH = 12;

    const repeatedPatterns: string[] = Object.values(getTickPatterns(timeframe)).flatMap((group) => {
      const patterns: string[] = group.filter((pattern) => pattern.length > MIN_LONG_PATTERN_LENGTH).map(String);
      return patterns.filter((pattern) => patterns.filter((otherPattern) => otherPattern === pattern).length > 2);
    });

    expect(repeatedPatterns).toEqual([]);
  });

  it.each(Object.values(Timeframe))('has more ticks the taller the bars are in %s', (timeframe) => {
    const HEIGHT_SECTION_INDEX = 2;

    const tickCounts: number[] = ['0', '1', '2', '3', '4', '5', '6'].map((heightSection) => {
      const entries: [string, number[][]][] = Object.entries(getTickPatterns(timeframe));
      const patterns: number[][] = entries.flatMap(([barType, group]) => (barType[HEIGHT_SECTION_INDEX] === heightSection ? group : []));
      return patterns.flat().length / patterns.length;
    });

    expect(tickCounts).toEqual([...new Set(tickCounts)].sort((a, b) => a - b));
  });

  it('has own patterns for every timeframe, except for those longer than 1M', () => {
    const patternsOfTimeframes = Object.values(Timeframe).map(getTickPatterns);
    expect(new Set(patternsOfTimeframes).size).toBe(patternsOfTimeframes.length - 2);
    expect(new Set(LONGEST_TIMEFRAMES.map(getTickPatterns)).size).toBe(1);
  });
});
