import { BacktestSignal, PeriodValue, Signal } from './interfaces';

export function getPeriodValue(periodValues: PeriodValue[] | undefined, period: number): number | undefined {
  return periodValues?.find((periodValue: PeriodValue) => periodValue.period === period)?.value;
}

export function isExitSignal(signal: Signal): boolean {
  return [Signal.ExitAll, Signal.Exit, Signal.Liquidation, Signal.TakeProfit, Signal.StopLoss].includes(signal);
}

export function opensPosition(backtestSignal: BacktestSignal): boolean {
  return !isExitSignal(backtestSignal.signal) && backtestSignal.size !== 0;
}
