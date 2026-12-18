import { BacktestSignal, Bar, Exchange, Signal, Timeframe, isExitSignal, opensPosition } from '@shared';
import { AutoParamsTickerMetrics } from '@interfaces';
import clock from '@clock';
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, MS_PER_SECOND, MS_PER_WEEK } from '@constants';

export function createSignal(signal: Omit<BacktestSignal, 'uniqueIdentifier'> & { uniqueIdentifier: unknown }): BacktestSignal {
  return { ...signal, uniqueIdentifier: JSON.stringify(signal.uniqueIdentifier) };
}

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

export function timeframeToMilliseconds(timeframe: Timeframe): number {
  const unit = timeframe.slice(-1);
  const value = Number(timeframe.slice(0, timeframe.length - 1));

  switch (unit) {
    case 'm':
      return value * MS_PER_MINUTE;
    case 'h':
      return value * MS_PER_HOUR;
    case 'd':
      return value * MS_PER_DAY;
    case 'w':
      return value * MS_PER_WEEK;
    case 'M':
      return value * 30 * MS_PER_DAY;
    default:
      return -1;
  }
}

export function calcBarCloseTime(openTime: number, timeframe: Timeframe, exchange: Exchange): number {
  const unit: string = timeframe.slice(-1);
  if (unit === 'm' || unit === 'h') return openTime + timeframeToMilliseconds(timeframe);

  const timeZone: string = getExchangeTimeZone(exchange);
  const openOffset: number = getTimeZoneOffset(openTime, timeZone);
  const localCloseTime: number = calcCalendarCloseTime(openTime + openOffset, timeframe);
  return localCloseTime - getTimeZoneOffset(localCloseTime - openOffset, timeZone);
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
  const local: Record<string, number> = Object.fromEntries(parts.map((part: Intl.DateTimeFormatPart) => [part.type, Number(part.value)]));
  const localTime: number = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return localTime - Math.floor(time / MS_PER_MINUTE) * MS_PER_MINUTE;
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

function calcCalendarCloseTime(openTime: number, timeframe: Timeframe): number {
  if (!timeframe.endsWith('M')) return openTime + timeframeToMilliseconds(timeframe);
  const closeDate = new Date(openTime);
  closeDate.setUTCMonth(closeDate.getUTCMonth() + Number(timeframe.slice(0, -1)));
  return closeDate.getTime();
}

export function timeframeToSeconds(timeframe: Timeframe): number {
  return timeframeToMilliseconds(timeframe) / MS_PER_SECOND;
}

export function timeframeToMinutes(timeframe: Timeframe): number {
  return timeframeToMilliseconds(timeframe) / MS_PER_MINUTE;
}

export function calcStartTime(timeframe: Timeframe): number {
  const unit = timeframe.slice(-1);
  const value = Number(timeframe.slice(0, timeframe.length - 1));
  const ms = timeframeToMilliseconds(timeframe);
  const now = clock.now();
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

export function calcTickerMetrics(bars: Bar[]): AutoParamsTickerMetrics {
  const profitChanges: number[] = [];
  let previousProfit = 0;
  let signalCount = 0;

  for (const bar of bars) {
    const profit = bar.backtest.profitWithCosts ?? 0;
    if (profit !== previousProfit) profitChanges.push(profit - previousProfit);
    previousProfit = profit;
    signalCount +=
      bar.backtest.signals?.filter((signal: BacktestSignal) => isExitSignal(signal.signal) || opensPosition(signal)).length ?? 0;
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
  const metrics: AutoParamsTickerMetrics[] = tickers.map((t) => calcTickerMetrics(t));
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
  const minutes = Math.floor(ms / MS_PER_MINUTE);
  const seconds = Math.floor((ms % MS_PER_MINUTE) / MS_PER_SECOND);
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function countBars(tickers: Bar[][]): number {
  return tickers.reduce((sum, bars) => sum + bars.length, 0);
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

export function isTriggeredExitSignal(signal?: Signal): boolean {
  const isExit: boolean = isExitSignal(signal);
  return isExit && signal !== Signal.ExitAll && signal !== Signal.Exit;
}
