import { Bar, getPeriodValue } from '@shared';
import { stepEma } from './ema';

export function stepMacd(bars: Bar[], fast: number, slow: number, signal: number): void {
  stepEma(bars, fast);
  stepEma(bars, slow);

  // for the first tick of the current bar, recalculates the indicator for previous bar close, because that tick may have never run. only applies for live
  if (bars.at(-1)?.indicators?.macd === undefined) calcMacd(bars, fast, slow, signal, bars.length - 2);
  calcMacd(bars, fast, slow, signal, bars.length - 1);
}

function calcMacd(bars: Bar[], fast: number, slow: number, signal: number, index: number): void {
  if (index < Math.max(fast, slow) - 1) return;

  const bar: Bar = bars[index];
  const fastEmaValue: number | undefined = getPeriodValue(bar.indicators?.ema, fast);
  const slowEmaValue: number | undefined = getPeriodValue(bar.indicators?.ema, slow);

  if (fastEmaValue === undefined || slowEmaValue === undefined) return;

  const macdLineValue: number = fastEmaValue - slowEmaValue;
  const signalValue: number | undefined = calcSignal(bars, macdLineValue, fast, slow, signal, index);
  if (signalValue === undefined) return;

  bar.indicators = { ...bar.indicators, macd: { macdLine: macdLineValue, signal: signalValue, histogram: macdLineValue - signalValue } };
}

function calcSignal(bars: Bar[], macdLineValue: number, fast: number, slow: number, signal: number, index: number): number | undefined {
  const previousSignal: number | undefined = bars[index - 1]?.indicators?.macd?.signal;

  if (previousSignal === undefined) {
    const firstMacdIndex: number = Math.max(fast, slow) - 1;
    if (index + 1 < firstMacdIndex + signal) return;

    const macdLines: number[] = bars
      .slice(firstMacdIndex, firstMacdIndex + signal)
      .map((bar: Bar) => getPeriodValue(bar.indicators!.ema, fast)! - getPeriodValue(bar.indicators!.ema, slow)!);

    return macdLines.reduce((sum, value) => sum + value, 0) / signal;
  }

  const smoothingFactor: number = 2 / (signal + 1);
  return (macdLineValue - previousSignal) * smoothingFactor + previousSignal;
}
