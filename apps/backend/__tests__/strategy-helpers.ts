import { Bars, StrategyParams } from '@shared';
import { StrategyState, TickPatterns } from '@interfaces';
import BacktestStepper from '../src/backtesting/backtest-stepper';
import Backtester from '../src/backtesting/backtester/backtester';
import { runTicksOfBar } from '../src/backtesting/tick-simulation/tick-simulation';
import Strategy from '../src/strategy';

export async function runStrategyOnAllBars(strategy: Strategy, bars: Bars, params: StrategyParams): Promise<void> {
  const state: StrategyState = {};
  bars.restart();
  while (bars.next()) await strategy.stepSetSignals(bars, state, params);
}

export async function runBacktestOnTicks(
  strategy: Strategy,
  bars: Bars,
  params: StrategyParams,
  commission: number,
  tickPatterns: TickPatterns,
): Promise<void> {
  const backtestStepper = new BacktestStepper(bars, strategy, new Backtester(), params, commission);
  bars.restart();
  while (bars.next()) await runTicksOfBar(bars, tickPatterns, backtestStepper);
}
