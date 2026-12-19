import { Bar, RsiValues } from '@shared';
import { RsiAverages } from '@interfaces';
import { calcWilderAverage } from './wilder-average';

export function stepRsi(bars: Bar[], period: number): void {
  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (bars.at(-1)?.indicators?.rsi === undefined) calcRsi(bars, period, bars.length - 2);
  calcRsi(bars, period, bars.length - 1);
}

export function calcCloseChange(bars: Bar[], index: number): number {
  return bars[index].prices.close - bars[index - 1].prices.close;
}

export function calcInitialRsiAverages(bars: Bar[], firstChangeIndex: number, lastChangeIndex: number): RsiAverages {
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

function calcRsi(bars: Bar[], period: number, index: number): void {
  if (index < period) return;

  const previousRsi: RsiValues | undefined = bars[index - 1]?.indicators?.rsi;

  const averages: RsiAverages =
    previousRsi === undefined
      ? calcInitialRsiAverages(bars, 1, period)
      : calcSmoothedRsiAverages(previousRsi, calcCloseChange(bars, index), period);

  const bar: Bar = bars[index];
  bar.indicators = { ...bar.indicators, rsi: { value: calcRsiValue(averages), ...averages } };
}
