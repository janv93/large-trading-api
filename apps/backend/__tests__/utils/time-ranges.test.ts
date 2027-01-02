import { describe, expect, it } from '@jest/globals';
import { Exchange, Timeframe } from '@shared';
import { ArchivePeriod, TimeRange } from '@interfaces';
import { calcBarCloseTime, calcMaxOpenTimeOfCompletedBar, getCalendarRanges, getGaps, splitTimeRange } from '@utils';

function createTimeRanges(ranges: number[][]): TimeRange[] {
  return ranges.map(([startTime, endTime]) => ({ startTime, endTime }));
}

describe('time ranges', () => {
  it.each([
    { period: ArchivePeriod.Month, dates: ['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01'] },
    { period: ArchivePeriod.Day, dates: ['2025-11-30', '2025-12-01', '2025-12-02'], endTime: Date.UTC(2025, 11, 2) },
  ])('returns every $period range that a time range touches', ({ period, dates, endTime = Date.UTC(2026, 0, 1) + 1 }) => {
    const times: number[] = dates.map((date) => Date.parse(date));
    const calendarRanges: TimeRange[] = getCalendarRanges({ startTime: Date.UTC(2025, 10, 30, 8), endTime }, period);

    expect(calendarRanges).toEqual(createTimeRanges(times.slice(1).map((time, i) => [times[i], time])));
  });

  it.each([
    { name: 'nothing is stored', stored: [], gaps: [[10, 50]] },
    { name: 'everything is stored', stored: [[0, 60]], gaps: [] },
    {
      name: 'neighboring ranges cover everything',
      stored: [
        [10, 30],
        [30, 50],
      ],
      gaps: [],
    },
    {
      name: 'the start, 2 parts in between and the end are missing',
      stored: [
        [15, 20],
        [25, 30],
        [35, 40],
      ],
      gaps: [
        [10, 15],
        [20, 25],
        [30, 35],
        [40, 50],
      ],
    },
    {
      name: 'stored ranges lie before and after',
      stored: [
        [0, 5],
        [60, 70],
      ],
      gaps: [[10, 50]],
    },
    {
      name: 'stored ranges overlap',
      stored: [
        [5, 30],
        [10, 20],
        [25, 40],
      ],
      gaps: [[40, 50]],
    },
  ])('finds the gaps when $name', ({ stored, gaps }) => {
    expect(getGaps(createTimeRanges(stored), { startTime: 10, endTime: 50 })).toEqual(createTimeRanges(gaps));
  });

  it('splits a time range into parts without a gap or an overlap', () => {
    expect(splitTimeRange({ startTime: 5, endTime: 27 }, 10)).toEqual(
      createTimeRanges([
        [5, 15],
        [15, 25],
        [25, 27],
      ]),
    );
    expect(splitTimeRange({ startTime: 5, endTime: 25 }, 10)).toEqual(
      createTimeRanges([
        [5, 15],
        [15, 25],
      ]),
    );
  });
});

describe('last completed open time', () => {
  const NEW_YORK_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });

  const NEW_YORK_MIDNIGHTS: number[] = Array.from({ length: 900 }, (_, i) => {
    const summerMidnight: number = Date.UTC(2025, 0, 1 + i, 4);
    return Number(NEW_YORK_HOUR.format(summerMidnight)) === 0 ? summerMidnight : summerMidnight + 3_600_000;
  });

  const UTC_MIDNIGHTS: number[] = Array.from({ length: 900 }, (_, i) => Date.UTC(2025, 0, 1 + i));

  it.each([
    [Exchange.Alpaca, NEW_YORK_MIDNIGHTS, Timeframe._1Day],
    [Exchange.Alpaca, NEW_YORK_MIDNIGHTS, Timeframe._1Week],
    [Exchange.Alpaca, NEW_YORK_MIDNIGHTS, Timeframe._1Month],
    [Exchange.Alpaca, NEW_YORK_MIDNIGHTS, Timeframe._3Months],
    [Exchange.Binance, UTC_MIDNIGHTS, Timeframe._1Day],
    [Exchange.Binance, UTC_MIDNIGHTS, Timeframe._1Month],
    [Exchange.Binance, UTC_MIDNIGHTS, Timeframe._1Hour],
  ])('separates completed from running %s bars', (exchange, midnights, timeframe) => {
    const openTimes: number[] = midnights.filter((_, i) => !timeframe.endsWith('M') || isFirstOfMonth(midnights[i]));
    const MOMENTS: number[] = [-1, 0, 1, 7_000_000, 40_000_000, 80_000_000];

    for (const midnight of midnights.slice(200, 800)) {
      for (const moment of MOMENTS) {
        const time: number = midnight + moment;
        const maxOpenTime: number = calcMaxOpenTimeOfCompletedBar(time, timeframe, exchange);
        const nearbyOpenTimes: number[] = openTimes.filter((openTime) => Math.abs(openTime - time) < 200 * 86_400_000);
        const completedOpenTimes: number[] = nearbyOpenTimes.filter((openTime) => calcBarCloseTime(openTime, timeframe, exchange) <= time);
        expect(nearbyOpenTimes.filter((openTime) => openTime <= maxOpenTime)).toEqual(completedOpenTimes);
      }
    }
  });
});

function isFirstOfMonth(midnight: number): boolean {
  return new Date(midnight + 12 * 3_600_000).getUTCDate() === 1;
}
