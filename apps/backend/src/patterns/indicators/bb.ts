import { Bar } from '@shared';
import { calcAverage, calcStandardDeviation } from '@utils';

export function stepBb(bars: Bar[], period: number): void {
  const i: number = bars.length - 1;
  if (i < period - 1) return;

  const closes: number[] = bars.slice(-period).map((bar: Bar) => bar.prices.close);
  const middleBand: number = calcAverage(closes);
  const standardDeviation: number = calcStandardDeviation(closes);
  const bar: Bar = bars[i];

  bar.indicators = {
    ...bar.indicators,
    bb: { upper: middleBand + 2 * standardDeviation, middle: middleBand, lower: middleBand - 2 * standardDeviation },
  };
}
