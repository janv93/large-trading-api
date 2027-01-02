import { ArchivePeriod, TimeRange } from '@interfaces';

export function getGaps(sortedTimeRanges: TimeRange[], { startTime, endTime }: TimeRange): TimeRange[] {
  const gaps: TimeRange[] = [];
  let gapStartTime: number = startTime;

  for (const timeRange of sortedTimeRanges) {
    const gapEndTime: number = Math.min(timeRange.startTime, endTime);
    if (gapStartTime < gapEndTime) gaps.push({ startTime: gapStartTime, endTime: gapEndTime });
    gapStartTime = Math.max(gapStartTime, timeRange.endTime);
  }

  if (gapStartTime < endTime) gaps.push({ startTime: gapStartTime, endTime });
  return gaps;
}

export function splitTimeRange({ startTime, endTime }: TimeRange, maxDurationMs: number): TimeRange[] {
  const timeRanges: TimeRange[] = [];

  for (let partStartTime = startTime; partStartTime < endTime; partStartTime += maxDurationMs) {
    timeRanges.push({ startTime: partStartTime, endTime: Math.min(partStartTime + maxDurationMs, endTime) });
  }

  return timeRanges;
}

export function getCalendarRanges({ startTime, endTime }: TimeRange, period: ArchivePeriod): TimeRange[] {
  const calendarRanges: TimeRange[] = [];
  let nextStartTime: number = startTime;

  while (nextStartTime < endTime) {
    const calendarRange: TimeRange = getCalendarRange(nextStartTime, period);
    calendarRanges.push(calendarRange);
    nextStartTime = calendarRange.endTime;
  }

  return calendarRanges;
}

export function isInTimeRange(time: number, { startTime, endTime }: TimeRange): boolean {
  return time >= startTime && time < endTime;
}

function getCalendarRange(time: number, period: ArchivePeriod): TimeRange {
  const date = new Date(time);
  const year: number = date.getUTCFullYear();
  const month: number = date.getUTCMonth();
  const day: number = date.getUTCDate();

  return period === ArchivePeriod.Month
    ? { startTime: Date.UTC(year, month), endTime: Date.UTC(year, month + 1) }
    : { startTime: Date.UTC(year, month, day), endTime: Date.UTC(year, month, day + 1) };
}
