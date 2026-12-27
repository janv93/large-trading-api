import { Bars, NumberColumn } from '@shared';
import { calcAverage } from '@utils';

export function stepSma(bars: Bars, period: number): void {
  const smas: NumberColumn = bars.smas.getOrAdd(period);
  const i: number = bars.index;
  if (i < period - 1) return;

  smas.set(i, calcAverage(bars.closePrices.slice(i - Math.floor(period) + 1, i + 1)));
}
