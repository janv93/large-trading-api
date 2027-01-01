import { BacktestSignal, Bars, Exchange, FrameType, Signal, Timeframe, encodeFrameHeader, isExitSignal } from '@shared';
import { Writable } from 'stream';
import { FLOATING_POINT_TOLERANCE, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, MS_PER_SECOND, MS_PER_WEEK } from '@constants';

export function createSignal(signal: Omit<BacktestSignal, 'uniqueIdentifier'> & { uniqueIdentifier: unknown }): BacktestSignal {
  return { ...signal, uniqueIdentifier: JSON.stringify(signal.uniqueIdentifier) };
}

export function getAlternatingSignal(barIndex: number): Signal | undefined {
  const BARS_PER_SIGNAL = 20;
  if (barIndex % BARS_PER_SIGNAL !== 0) return undefined;
  return barIndex % (2 * BARS_PER_SIGNAL) === 0 ? Signal.Buy : Signal.Sell;
}

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

const MS_PER_TIMEFRAME_UNIT: Record<string, number> = {
  m: MS_PER_MINUTE,
  h: MS_PER_HOUR,
  d: MS_PER_DAY,
  w: MS_PER_WEEK,
  M: 30 * MS_PER_DAY,
};

export function timeframeToMilliseconds(timeframe: Timeframe): number {
  const unit: string = timeframe.slice(-1);
  const value: number = Number(timeframe.slice(0, -1));
  return value * MS_PER_TIMEFRAME_UNIT[unit];
}

export function calcBarCloseTime(openTime: number, timeframe: Timeframe, exchange: Exchange): number {
  const unit: string = timeframe.slice(-1);
  if (unit === 'm' || unit === 'h') return openTime + timeframeToMilliseconds(timeframe);

  const timeZone: string = getExchangeTimeZone(exchange);
  const openOffset: number = getTimeZoneOffset(openTime, timeZone);
  const localCloseTime: number = calcCalendarCloseTime(openTime + openOffset, timeframe);
  return localCloseTime - getTimeZoneOffset(localCloseTime - openOffset, timeZone);
}

export function calcNextBarOpenTime(lastOpenTime: number, timeframe: Timeframe, exchange: Exchange, time: number): number {
  let openTime: number = calcBarCloseTime(lastOpenTime, timeframe, exchange);
  if (time <= openTime) return openTime;

  if (timeframe.endsWith('m') || timeframe.endsWith('h')) {
    const elapsedMs: number = time - openTime;
    return time - (elapsedMs % timeframeToMilliseconds(timeframe));
  }

  let closeTime: number = calcBarCloseTime(openTime, timeframe, exchange);

  while (closeTime <= time) {
    openTime = closeTime;
    closeTime = calcBarCloseTime(openTime, timeframe, exchange);
  }

  return openTime;
}

export function calcMaxOpenTimeOfCompletedBar(time: number, timeframe: Timeframe, exchange: Exchange): number {
  if (timeframe.endsWith('m') || timeframe.endsWith('h')) return time - timeframeToMilliseconds(timeframe);

  const timeZone: string = getExchangeTimeZone(exchange);
  const offset: number = getTimeZoneOffset(time, timeZone);
  const localOpenTime: number = calcCalendarOpenTime(time + offset, timeframe);
  return localOpenTime - getTimeZoneOffset(localOpenTime - offset, timeZone);
}

export function getCompletedBarIndices(bars: Bars, time: number): number[] {
  const { openTimes, timeframe, exchange } = bars;
  return bars.getIndices().filter((i) => calcBarCloseTime(openTimes.at(i), timeframe, exchange) <= time);
}

export function getExchangeTimeZone(exchange: Exchange): string {
  switch (exchange) {
    case Exchange.Alpaca:
      return 'America/New_York';
    case Exchange.Binance:
    case Exchange.Kucoin:
      return 'UTC';
  }
}

export function getTimeZoneOffset(time: number, timeZone: string): number {
  const parts: Intl.DateTimeFormatPart[] = getDateTimeFormat(timeZone).formatToParts(time);
  const localDateParts: Record<string, number> = Object.fromEntries(
    parts.map((part: Intl.DateTimeFormatPart) => [part.type, Number(part.value)]),
  );
  const localTime: number = Date.UTC(
    localDateParts.year,
    localDateParts.month - 1,
    localDateParts.day,
    localDateParts.hour,
    localDateParts.minute,
  );
  return localTime - Math.floor(time / MS_PER_MINUTE) * MS_PER_MINUTE;
}

function getDateTimeFormat(timeZone: string): Intl.DateTimeFormat {
  const cachedDateTimeFormat: Intl.DateTimeFormat | undefined = dateTimeFormats.get(timeZone);
  if (cachedDateTimeFormat) return cachedDateTimeFormat;

  const dateTimeFormat: Intl.DateTimeFormat = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  });

  dateTimeFormats.set(timeZone, dateTimeFormat);
  return dateTimeFormat;
}

function calcCalendarCloseTime(openTime: number, timeframe: Timeframe): number {
  if (!timeframe.endsWith('M')) return openTime + timeframeToMilliseconds(timeframe);
  const closeDate = new Date(openTime);
  closeDate.setUTCMonth(closeDate.getUTCMonth() + Number(timeframe.slice(0, -1)));
  return closeDate.getTime();
}

function calcCalendarOpenTime(closeTime: number, timeframe: Timeframe): number {
  if (!timeframe.endsWith('M')) return closeTime - timeframeToMilliseconds(timeframe);
  const closeDate = new Date(closeTime);
  return Date.UTC(closeDate.getUTCFullYear(), closeDate.getUTCMonth() - Number(timeframe.slice(0, -1)), 1);
}

export function timeframeToSeconds(timeframe: Timeframe): number {
  return timeframeToMilliseconds(timeframe) / MS_PER_SECOND;
}

export function timeframeToMinutes(timeframe: Timeframe): number {
  return timeframeToMilliseconds(timeframe) / MS_PER_MINUTE;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export function calcSharpe(changes: number[]): number {
  const averageChange: number = calcAverage(changes);
  const deviation: number = calcStandardDeviation(changes);
  const isWithoutNoise: boolean = deviation <= Math.abs(averageChange) * FLOATING_POINT_TOLERANCE;
  return isWithoutNoise ? 0 : averageChange / deviation;
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / MS_PER_MINUTE);
  const seconds = Math.floor((ms % MS_PER_MINUTE) / MS_PER_SECOND);
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function countBars(tickers: Bars[]): number {
  return tickers.reduce((sum, bars) => sum + bars.lengthAtIndex, 0);
}

export function writeFrame(output: Writable, type: FrameType, content: Uint8Array): boolean {
  output.write(encodeFrameHeader(type, content.length));
  return output.write(content);
}

export function removeFloatingPointError(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

export function calcAverage(numbers: number[]): number {
  return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
}

export function calcStandardDeviation(numbers: number[]): number {
  const average: number = calcAverage(numbers);
  const squaredDeviationSum: number = numbers.reduce((sum: number, x: number) => sum + (x - average) ** 2, 0);
  return Math.sqrt(squaredDeviationSum / numbers.length);
}

export function calcAverageAbsoluteRelativeChange(numbers: number[]): number {
  if (numbers.length < 2) return 0;
  let totalChange = 0;

  for (let i = 1; i < numbers.length; i++) {
    const change = Math.abs(numbers[i] - numbers[i - 1]) / numbers[i - 1];
    totalChange += change;
  }

  return totalChange / (numbers.length - 1);
}

export function getUniqueSignals(signals: readonly BacktestSignal[]): BacktestSignal[] {
  const identifiers = new Set<string>();

  return signals.filter((signal: BacktestSignal) => {
    if (signal.uniqueIdentifier === undefined) return true;
    if (identifiers.has(signal.uniqueIdentifier)) return false;
    identifiers.add(signal.uniqueIdentifier);
    return true;
  });
}

export function isTriggeredExitSignal(signal: Signal): boolean {
  const isExit: boolean = isExitSignal(signal);
  return isExit && signal !== Signal.ExitAll && signal !== Signal.Exit;
}
