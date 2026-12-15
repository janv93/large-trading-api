import { cloneDeep } from 'lodash';
import { BacktestSignal, Bar, Exchange, PeriodValue, Signal, TickerMetrics, Timeframe } from './interfaces';

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

export function createSignal(signal: Omit<BacktestSignal, 'uniqueIdentifier'> & { uniqueIdentifier: unknown }): BacktestSignal {
  return { ...signal, uniqueIdentifier: JSON.stringify(signal.uniqueIdentifier) };
}

export function timeframeToMilliseconds(timeframe: Timeframe): number {
  const unit = timeframe.slice(-1);
  const value = Number(timeframe.slice(0, timeframe.length - 1));

  switch (unit) {
    case 'm':
      return value * 60000;
    case 'h':
      return value * 60 * 60000;
    case 'd':
      return value * 24 * 60 * 60000;
    case 'w':
      return value * 7 * 24 * 60 * 60000;
    case 'M':
      return value * 30 * 24 * 60 * 60000;
    default:
      return -1;
  }
}

export function calcBarEndTime(openTime: number, timeframe: Timeframe, exchange: Exchange): number {
  const unit: string = timeframe.slice(-1);
  if (unit === 'm' || unit === 'h') return openTime + timeframeToMilliseconds(timeframe);

  const timeZone: string = getExchangeTimeZone(exchange);
  const openOffset: number = getTimeZoneOffset(openTime, timeZone);
  const localEndTime: number = calcCalendarEndTime(openTime + openOffset, timeframe);
  return localEndTime - getTimeZoneOffset(localEndTime - openOffset, timeZone);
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

export function getExchangeTimeframes(exchange: Exchange): Timeframe[] {
  const unsupportedTimeframes: Timeframe[] = getUnsupportedTimeframes(exchange);
  return Object.values(Timeframe).filter((timeframe: Timeframe) => !unsupportedTimeframes.includes(timeframe));
}

function getUnsupportedTimeframes(exchange: Exchange): Timeframe[] {
  switch (exchange) {
    case Exchange.Alpaca:
      return [Timeframe._3Days];
    case Exchange.Binance:
      return [Timeframe._3Months, Timeframe._6Months];
    case Exchange.Kucoin:
      return [Timeframe._6Hours, Timeframe._3Days, Timeframe._1Month, Timeframe._3Months, Timeframe._6Months];
  }
}

export function getTimeZoneOffset(time: number, timeZone: string): number {
  const parts: Intl.DateTimeFormatPart[] = getDateTimeFormat(timeZone).formatToParts(time);
  const local: Record<string, number> = Object.fromEntries(parts.map((part: Intl.DateTimeFormatPart) => [part.type, Number(part.value)]));
  const localTime: number = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return localTime - Math.floor(time / 60_000) * 60_000;
}

function getDateTimeFormat(timeZone: string): Intl.DateTimeFormat {
  const dateTimeFormat: Intl.DateTimeFormat =
    dateTimeFormats.get(timeZone) ??
    new Intl.DateTimeFormat('en-US', {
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

function calcCalendarEndTime(openTime: number, timeframe: Timeframe): number {
  if (!timeframe.endsWith('M')) return openTime + timeframeToMilliseconds(timeframe);
  const endDate = new Date(openTime);
  endDate.setUTCMonth(endDate.getUTCMonth() + Number(timeframe.slice(0, -1)));
  return endDate.getTime();
}

export function timeframeToSeconds(timeframe: Timeframe): number {
  return timeframeToMilliseconds(timeframe) / 1000;
}

export function timeframeToMinutes(timeframe: Timeframe): number {
  return timeframeToSeconds(timeframe) / 60;
}

export function createUrl(baseUrl: string, queryObj: any): string {
  let url = baseUrl;
  let firstParam = true;

  Object.keys(queryObj).forEach((param) => {
    const query = param + '=' + queryObj[param];
    url += firstParam ? '?' : '&';
    url += query;
    firstParam = false;
  });

  return url;
}

export function timestampToDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString('de-DE', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function timestampsToDateRange(timestampStart: number, timestampEnd: number): string {
  return `From ${timestampToDate(timestampStart)} to ${timestampToDate(timestampEnd)}`;
}

export function calcStartTime(timeframe: Timeframe): number {
  const unit = timeframe.slice(-1);
  const value = Number(timeframe.slice(0, timeframe.length - 1));
  const ms = timeframeToMilliseconds(timeframe);
  const now = Date.now();
  const minTimestamp = 1000000000000; // Sept 2001 — minimum valid 13-digit ms timestamp, relevant for kucoin

  switch (unit) {
    case 'm':
      return Math.max(now - ms * 100 * 1000, minTimestamp); // 100k * 1 min = 69 days - 100k * 15 min = 1k days
    case 'h':
      return Math.max(now - ms * Math.round(100 / value) * 1000, minTimestamp); // 100k hours = 4k days
    case 'd':
      return Math.max(now - ms * Math.round(10 / value) * 1000, minTimestamp); // 10k days = 27 years
    case 'w':
      return Math.max(now - ms * 1000, minTimestamp); // 1k weeks = 38 years
    case 'M':
      return Math.max(now - ms * 100, minTimestamp);
    default:
      throw `timeframe ${timeframe} does not exist`;
  }
}

export function isBarOutdated(timeframe: Timeframe, lastOpen: number, lastFetch?: number): boolean {
  const unit = timeframe.slice(-1);
  const now = Date.now();
  const timeframeMs = timeframeToMilliseconds(timeframe);

  // e.g. if timeframe 1h and last fetch < 1h ago there are no new bars
  if (lastFetch && now - lastFetch < timeframeMs) return false;

  const diff = now - lastOpen;

  switch (unit) {
    case 'm':
      return diff > 15 * 60 * 1000; // 15 min
    default:
      return diff > 3 * timeframeMs; // 3 timeframes for anything > minutes
  }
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

    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function getWithinTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout!: ReturnType<typeof setTimeout>;

  const timedOut = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timedOut]);
  } finally {
    clearTimeout(timeout);
  }
}

export function cutOngoingBar(bars: Bar[]): Bar[] {
  if (!bars.length) return bars;
  const last: Bar = bars[bars.length - 1];

  if (calcBarEndTime(last.times.open, last.timeframe, last.exchange) > Date.now()) {
    return bars.slice(0, -1);
  }

  return bars;
}

export function getBarProfit(bar: Bar, includeCosts: boolean): number {
  return (includeCosts ? bar.backtest.profitWithCosts : bar.backtest.profitWithoutCosts) ?? 0;
}

export function getTickerKey(bar: Bar): string {
  return [bar.exchange, bar.symbol, bar.feed].join(':');
}

export function findBarIndex(bars: Bar[], openTime: number): number {
  let low: number = 0;
  let high: number = bars.length - 1;

  while (low <= high) {
    const middle: number = Math.floor((low + high) / 2);
    const middleOpenTime: number = bars[middle].times.open;
    if (middleOpenTime === openTime) return middle;
    if (middleOpenTime < openTime) low = middle + 1;
    else high = middle - 1;
  }

  return -1;
}

export function calcTickerMetrics(bars: Bar[]): TickerMetrics {
  const profitChanges: number[] = [];
  let previousProfit = 0;
  let signalCount = 0;

  for (const bar of bars) {
    const profit = bar.backtest.profitWithCosts ?? 0;
    if (profit !== previousProfit) profitChanges.push(profit - previousProfit);
    previousProfit = profit;
    signalCount += bar.backtest.signals?.length ?? 0;
  }

  const rawProfit = bars.at(-1)?.backtest.profitWithCosts ?? 0;
  const sign = rawProfit >= 0 ? 1 : -1;
  const sqrtProfit = rawProfit === 0 ? 0 : sign * Math.sqrt(Math.abs(rawProfit));
  const sharpe: number = calcSharpe(profitChanges);
  return { sqrtProfit, sharpe, signalCount };
}

function calcSharpe(changes: number[]): number {
  const averageChange: number = calcAverage(changes);
  const variance: number = calcAverage(changes.map((change: number) => (change - averageChange) ** 2));
  const deviation: number = Math.sqrt(variance);
  const isWithoutNoise: boolean = deviation <= Math.abs(averageChange) * 1e-9;
  if (isWithoutNoise) return 0;

  return averageChange / deviation;
}

export function calcScore(tickers: Bar[][]): number {
  const metrics: TickerMetrics[] = tickers.map((t) => calcTickerMetrics(t));
  const totalWeight = metrics.reduce((sum, m) => sum + Math.sqrt(m.signalCount), 0);
  if (totalWeight === 0) return 0;

  // less signals = less weight
  const avgSqrtProfit: number = metrics.reduce((sum, m) => sum + m.sqrtProfit * Math.sqrt(m.signalCount), 0) / totalWeight;
  const direction: number = avgSqrtProfit < 0 ? -1 : 1;
  const sameDirectionWeight: number = metrics.reduce((sum, m) => sum + (m.sqrtProfit * direction > 0 ? Math.sqrt(m.signalCount) : 0), 0);
  const avgSameDirectionSharpe: number =
    sameDirectionWeight === 0
      ? 0
      : metrics.reduce((sum, m) => sum + (m.sqrtProfit * direction > 0 ? m.sharpe * direction * Math.sqrt(m.signalCount) : 0), 0) /
        sameDirectionWeight;
  const sameDirectionRatio: number = sameDirectionWeight / totalWeight;
  return avgSqrtProfit * sameDirectionRatio * avgSameDirectionSharpe;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function countBars(tickers: Bar[][]): number {
  return tickers.reduce((sum, bars) => sum + bars.length, 0);
}

export function getPeriodValue(periodValues: PeriodValue[] | undefined, period: number): number | undefined {
  return periodValues?.find((periodValue: PeriodValue) => periodValue.period === period)?.value;
}

export function clone<T>(original: T): T {
  return cloneDeep(original);
}

export function calcAverage(numbers: number[]): number {
  return numbers.reduce((sum, num) => sum + num, 0) / numbers.length;
}

export function calcAverageChangeInPercent(numbers: number[]): number {
  if (numbers.length < 2) return 0;
  let totalChange = 0;

  for (let i = 1; i < numbers.length; i++) {
    const change = Math.abs(numbers[i] - numbers[i - 1]) / numbers[i - 1];
    totalChange += change;
  }

  return totalChange / (numbers.length - 1);
}

// e.g. 10 -> 15 = 0.5
export function calcPriceChange(startPrice: number, endPrice: number): number {
  return (endPrice - startPrice) / startPrice;
}

export function isCloseSignal(signal?: Signal): boolean {
  if (!signal) return false;
  return [Signal.CloseAll, Signal.Close, Signal.Liquidation, Signal.TakeProfit, Signal.StopLoss].includes(signal);
}

export function isForceCloseSignal(signal?: Signal): boolean {
  const isClose: boolean = isCloseSignal(signal);
  return isClose && signal !== Signal.CloseAll && signal !== Signal.Close;
}
