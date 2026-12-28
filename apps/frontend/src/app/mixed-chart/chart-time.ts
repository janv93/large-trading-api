import { Bars, Timeframe } from '@shared';
import { TickMarkType, UTCTimestamp } from 'lightweight-charts';

const MONTH_NAMES: string[] = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getBarTime(bars: Bars, i: number): UTCTimestamp {
  return (bars.openTimes.at(i) / 1000) as UTCTimestamp;
}

export function formatBarTime(time: UTCTimestamp, timeframe: Timeframe): string {
  const date = new Date(time * 1000);
  const weekday: string = date.toLocaleDateString('en-US', { weekday: 'short' });
  const shortYear: string = date.getFullYear().toString().slice(-2);
  const dateText = `${weekday} ${padToTwoDigits(date.getDate())} ${MONTH_NAMES[date.getMonth()]} '${shortYear}`;
  return isIntradayTimeframe(timeframe) ? `${dateText}   ${formatClockTime(date, timeframe)}` : dateText;
}

export function formatTickMark(time: UTCTimestamp, tickMarkType: TickMarkType, timeframe: Timeframe, barsPerPoint: number): string {
  const isClockTime: boolean = [TickMarkType.Time, TickMarkType.TimeWithSeconds].includes(tickMarkType);
  const date = new Date((isClockTime ? getRoundTime(time, timeframe, barsPerPoint) : time) * 1000);
  if (tickMarkType === TickMarkType.Year) return date.getFullYear().toString();
  if (tickMarkType === TickMarkType.Month) return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
  if (tickMarkType === TickMarkType.DayOfMonth) return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]}`;
  return formatClockTime(date, timeframe);
}

function getRoundTime(time: UTCTimestamp, timeframe: Timeframe, barsPerPoint: number): number {
  const ROUND_MINUTES: number[] = [720, 360, 180, 60, 30, 10, 5];
  const timeframeMinutes: number = parseInt(timeframe) * (getTimeframeUnit(timeframe) === 'h' ? 60 : 1);
  const previousPointTime: number = time - barsPerPoint * timeframeMinutes * 60;
  const roundTimes: number[] = ROUND_MINUTES.map((minutes: number) => time - (time % (minutes * 60)));
  return roundTimes.find((roundTime: number) => roundTime > previousPointTime) ?? time;
}

function formatClockTime(date: Date, timeframe: Timeframe): string {
  const minutes: string = getTimeframeUnit(timeframe) === 'm' ? padToTwoDigits(date.getMinutes()) : '00';
  return `${padToTwoDigits(date.getHours())}:${minutes}`;
}

function isIntradayTimeframe(timeframe: Timeframe): boolean {
  return ['m', 'h'].includes(getTimeframeUnit(timeframe));
}

function getTimeframeUnit(timeframe: Timeframe): string {
  return timeframe.slice(-1);
}

function padToTwoDigits(value: number): string {
  return value.toString().padStart(2, '0');
}
