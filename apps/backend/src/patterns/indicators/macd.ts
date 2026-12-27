import { Bars, NumberColumn } from '@shared';
import { calcAverage } from '@utils';
import { calcEmaValue, stepEma } from './ema';

export function stepMacd(bars: Bars, fast: number, slow: number, signal: number): void {
  stepEma(bars, fast);
  stepEma(bars, slow);

  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (!bars.macdLines.has(bars.index)) calcMacd(bars, fast, slow, signal, bars.index - 1);
  calcMacd(bars, fast, slow, signal, bars.index);
}

function calcMacd(bars: Bars, fast: number, slow: number, signal: number, index: number): void {
  if (index < Math.max(fast, slow) - 1) return;

  const macdLineValue: number = calcMacdLine(bars, fast, slow, index);
  const signalValue: number | undefined = calcSignal(bars, macdLineValue, fast, slow, signal, index);

  if (signalValue !== undefined) {
    bars.macdLines.set(index, macdLineValue);
    bars.macdSignals.set(index, signalValue);
    bars.macdHistograms.set(index, macdLineValue - signalValue);
  }
}

function calcMacdLine(bars: Bars, fast: number, slow: number, index: number): number {
  return bars.emas.get(fast)!.at(index) - bars.emas.get(slow)!.at(index);
}

function calcSignal(bars: Bars, macdLineValue: number, fast: number, slow: number, signal: number, index: number): number | undefined {
  const signals: NumberColumn = bars.macdSignals;

  if (!signals.has(index - 1)) {
    const firstMacdIndex: number = Math.ceil(Math.max(fast, slow)) - 1;
    if (index + 1 < firstMacdIndex + signal) return;

    const macdLines: number[] = [];
    for (let i = firstMacdIndex; i < firstMacdIndex + Math.floor(signal); i++) macdLines.push(calcMacdLine(bars, fast, slow, i));
    return calcAverage(macdLines);
  }

  return calcEmaValue(signals.at(index - 1), macdLineValue, signal);
}
