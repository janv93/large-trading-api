import { Bar } from '@shared';
import { calcAverage } from '@utils';
import { getUpdatedPeriodValues } from './period-values';

export function stepSma(bars: Bar[], period: number): void {
  const i: number = bars.length - 1;
  if (i < period - 1) return;

  const smaValue: number = calcAverage(bars.slice(-period).map((bar: Bar) => bar.prices.close));
  const bar: Bar = bars[i];
  bar.indicators = { ...bar.indicators, sma: getUpdatedPeriodValues(bar.indicators?.sma, period, smaValue) };
}
