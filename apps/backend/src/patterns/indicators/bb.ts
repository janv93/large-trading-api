import { Bars } from '@shared';
import { calcAverage, calcStandardDeviation } from '@utils';

export function stepBb(bars: Bars, period: number): void {
  if (!bars.middleBollingerBands.has(bars.index)) calcBb(bars, period, bars.index - 1);
  calcBb(bars, period, bars.index);
}

function calcBb(bars: Bars, period: number, index: number): void {
  if (index < period - 1) return;

  const closes: number[] = bars.closePrices.slice(index - period + 1, index + 1);
  const middleBand: number = calcAverage(closes);
  const standardDeviation: number = calcStandardDeviation(closes);
  bars.upperBollingerBands.set(index, middleBand + 2 * standardDeviation);
  bars.middleBollingerBands.set(index, middleBand);
  bars.lowerBollingerBands.set(index, middleBand - 2 * standardDeviation);
}
