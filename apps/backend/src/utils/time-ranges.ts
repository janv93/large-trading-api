import { TimeRange } from '@interfaces';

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

export function isInTimeRange(time: number, { startTime, endTime }: TimeRange): boolean {
  return time >= startTime && time < endTime;
}
