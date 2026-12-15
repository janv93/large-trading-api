import { Bar, getPeriodValue } from '@shared';
import { getUpdatedPeriodValues } from './period-values';

export function stepEma(bars: Bar[], period: number): void {
  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (getPeriodValue(bars.at(-1)?.indicators?.ema, period) === undefined) calcEma(bars, period, bars.length - 2);
  calcEma(bars, period, bars.length - 1);
}

function calcEma(bars: Bar[], period: number, index: number): void {
  if (index < period - 1) return;

  const previousEma: number | undefined = getPeriodValue(bars[index - 1]?.indicators?.ema, period);
  let currentEma: number;

  if (previousEma === undefined) {
    currentEma = bars.slice(0, period).reduce((sum, bar) => sum + bar.prices.close, 0) / period;
  } else {
    const smoothingFactor: number = 2 / (period + 1);
    currentEma = (bars[index].prices.close - previousEma) * smoothingFactor + previousEma;
  }

  const bar: Bar = bars[index];
  bar.indicators = { ...bar.indicators, ema: getUpdatedPeriodValues(bar.indicators?.ema, period, currentEma) };
}
