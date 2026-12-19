import { Bar, getPeriodValue } from '@shared';
import { calcAverage } from '@utils';
import { getUpdatedPeriodValues } from './period-values';

export function stepEma(bars: Bar[], period: number): void {
  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (getPeriodValue(bars.at(-1)?.indicators?.ema, period) === undefined) calcEma(bars, period, bars.length - 2);
  calcEma(bars, period, bars.length - 1);
}

export function calcEmaValue(previousEma: number, value: number, period: number): number {
  const smoothingFactor: number = 2 / (period + 1);
  return (value - previousEma) * smoothingFactor + previousEma;
}

function calcEma(bars: Bar[], period: number, index: number): void {
  if (index < period - 1) return;

  const previousEma: number | undefined = getPeriodValue(bars[index - 1]?.indicators?.ema, period);
  let currentEma: number;

  if (previousEma === undefined) {
    currentEma = calcAverage(bars.slice(0, period).map((bar: Bar) => bar.prices.close));
  } else {
    currentEma = calcEmaValue(previousEma, bars[index].prices.close, period);
  }

  const bar: Bar = bars[index];
  bar.indicators = { ...bar.indicators, ema: getUpdatedPeriodValues(bar.indicators?.ema, period, currentEma) };
}
