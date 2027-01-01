import { Bars, NumberColumn } from '@shared';
import { calcAverage } from '@utils';

export function stepSma(bars: Bars, period: number): void {
  const smas: NumberColumn = bars.smas.getOrAdd(period);
  if (!smas.has(bars.index)) calcSma(bars, smas, period, bars.index - 1);
  calcSma(bars, smas, period, bars.index);
}

function calcSma(bars: Bars, smas: NumberColumn, period: number, index: number): void {
  if (index < period - 1) return;

  smas.set(index, calcAverage(bars.closePrices.slice(index - period + 1, index + 1)));
}
