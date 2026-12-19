import { Bar } from '@shared';
import { calcWilderAverage } from './wilder-average';

export function stepAtr(bars: Bar[], period: number): void {
  const completedIndex: number = bars.length - 2;
  if (completedIndex < period) return;

  const previousAtr: number | undefined = bars[completedIndex - 1].indicators?.atr;
  let atr: number = 0;

  if (previousAtr === undefined) {
    for (let barIndex = 1; barIndex <= period; barIndex++) atr += calcTrueRange(bars, barIndex);
    atr /= period;
  } else {
    atr = calcWilderAverage(previousAtr, calcTrueRange(bars, completedIndex), period);
  }

  const completedBar: Bar = bars[completedIndex];
  completedBar.indicators = { ...completedBar.indicators, atr };
}

export function calcTrueRange(bars: Bar[], index: number): number {
  const high: number = bars[index].prices.high;
  const low: number = bars[index].prices.low;
  const previousClose: number = bars[index - 1].prices.close;
  return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
}
