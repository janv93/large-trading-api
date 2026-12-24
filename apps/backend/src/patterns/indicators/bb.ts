import { Bars, Indicator } from '@shared';
import { calcAverage, calcStandardDeviation } from '@utils';

export function stepBb(bars: Bars, period: number): void {
  const i: number = bars.index;
  if (i < period - 1) return;

  const closes: number[] = bars.closePrices.slice(i - Math.floor(period) + 1, i + 1);
  const middleBand: number = calcAverage(closes);
  const standardDeviation: number = calcStandardDeviation(closes);
  bars.getIndicator(Indicator.UpperBollingerBand).set(i, middleBand + 2 * standardDeviation);
  bars.getIndicator(Indicator.MiddleBollingerBand).set(i, middleBand);
  bars.getIndicator(Indicator.LowerBollingerBand).set(i, middleBand - 2 * standardDeviation);
}
