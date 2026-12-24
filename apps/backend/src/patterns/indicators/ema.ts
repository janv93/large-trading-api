import { Bars, Indicator, NumberColumn } from '@shared';
import { calcAverage } from '@utils';

export function stepEma(bars: Bars, period: number): NumberColumn {
  const emas: NumberColumn = bars.getIndicator(Indicator.Ema, period);
  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (!emas.has(bars.index)) calcEma(bars, emas, period, bars.index - 1);
  calcEma(bars, emas, period, bars.index);
  return emas;
}

export function calcEmaValue(previousEma: number, value: number, period: number): number {
  const smoothingFactor: number = 2 / (period + 1);
  return (value - previousEma) * smoothingFactor + previousEma;
}

function calcEma(bars: Bars, emas: NumberColumn, period: number, index: number): void {
  if (index < period - 1) return;

  if (emas.has(index - 1)) {
    emas.set(index, calcEmaValue(emas.at(index - 1), bars.closePrices.at(index), period));
  } else {
    emas.set(index, calcAverage(bars.closePrices.slice(0, Math.floor(period))));
  }
}
