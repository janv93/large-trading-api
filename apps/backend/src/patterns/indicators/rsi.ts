import { Bars, Indicator, NumberColumn } from '@shared';
import { RsiAverages } from '@interfaces';
import { calcWilderAverage } from './wilder-average';

export function stepRsi(bars: Bars, period: number): NumberColumn {
  const rsis: NumberColumn = bars.getIndicator(Indicator.Rsi);
  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (!rsis.has(bars.index)) calcRsi(bars, period, bars.index - 1);
  calcRsi(bars, period, bars.index);
  return rsis;
}

export function calcCloseChange(bars: Bars, index: number): number {
  return bars.closePrices.at(index) - bars.closePrices.at(index - 1);
}

export function calcInitialRsiAverages(bars: Bars, firstChangeIndex: number, lastChangeIndex: number): RsiAverages {
  const changeCount: number = lastChangeIndex - firstChangeIndex + 1;
  if (changeCount === 0) return { avgGain: 0, avgLoss: 0 };

  let gainSum: number = 0;
  let lossSum: number = 0;

  for (let i = firstChangeIndex; i <= lastChangeIndex; i++) {
    const change: number = calcCloseChange(bars, i);

    if (change > 0) {
      gainSum += change;
    } else {
      lossSum += Math.abs(change);
    }
  }

  return { avgGain: gainSum / changeCount, avgLoss: lossSum / changeCount };
}

export function calcSmoothedRsiAverages(previousAverages: RsiAverages, change: number, period: number): RsiAverages {
  const gain: number = change > 0 ? change : 0;
  const loss: number = change < 0 ? Math.abs(change) : 0;

  return {
    avgGain: calcWilderAverage(previousAverages.avgGain, gain, period),
    avgLoss: calcWilderAverage(previousAverages.avgLoss, loss, period),
  };
}

export function calcRsiValue(averages: RsiAverages): number {
  const relativeStrength: number = averages.avgLoss === 0 ? Infinity : averages.avgGain / averages.avgLoss;
  return 100 - 100 / (1 + relativeStrength);
}

function calcRsi(bars: Bars, period: number, index: number): void {
  if (index < period) return;

  const averages: RsiAverages = calcRsiAverages(bars, period, index);
  bars.getIndicator(Indicator.Rsi).set(index, calcRsiValue(averages));
  bars.getIndicator(Indicator.AverageGain).set(index, averages.avgGain);
  bars.getIndicator(Indicator.AverageLoss).set(index, averages.avgLoss);
}

function calcRsiAverages(bars: Bars, period: number, index: number): RsiAverages {
  const averageGains: NumberColumn = bars.getIndicator(Indicator.AverageGain);
  const averageLosses: NumberColumn = bars.getIndicator(Indicator.AverageLoss);
  if (!averageGains.has(index - 1)) return calcInitialRsiAverages(bars, 1, period);

  const previousAverages: RsiAverages = { avgGain: averageGains.at(index - 1), avgLoss: averageLosses.at(index - 1) };
  return calcSmoothedRsiAverages(previousAverages, calcCloseChange(bars, index), period);
}
