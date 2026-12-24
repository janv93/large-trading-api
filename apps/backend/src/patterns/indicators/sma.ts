import { Bars, Indicator } from '@shared';
import { calcAverage } from '@utils';

export function stepSma(bars: Bars, period: number): void {
  const i: number = bars.index;
  if (i < period - 1) return;

  const smaValue: number = calcAverage(bars.closePrices.slice(i - Math.floor(period) + 1, i + 1));
  bars.getIndicator(Indicator.Sma, period).set(i, smaValue);
}
