import { Bars, Indicator, NumberColumn } from '@shared';
import { calcWilderAverage } from './wilder-average';

export function stepAtr(bars: Bars, period: number): void {
  const completedIndex: number = bars.index - 1;
  if (completedIndex < period) return;

  const atrs: NumberColumn = bars.getIndicator(Indicator.Atr);
  let atr: number = 0;

  if (atrs.has(completedIndex - 1)) {
    atr = calcWilderAverage(atrs.at(completedIndex - 1), calcTrueRange(bars, completedIndex), period);
  } else {
    for (let i = 1; i <= period; i++) atr += calcTrueRange(bars, i);
    atr /= period;
  }

  atrs.set(completedIndex, atr);
}

export function calcTrueRange(bars: Bars, index: number): number {
  const high: number = bars.highPrices.at(index);
  const low: number = bars.lowPrices.at(index);
  const previousClose: number = bars.closePrices.at(index - 1);
  return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
}
