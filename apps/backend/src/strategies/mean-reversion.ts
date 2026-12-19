import { BacktestSignal, Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

enum Action {
  Buy,
  StartTrail,
  Exit,
  SetHigh,
  Skip,
}

export default class MeanReversion extends Strategy {
  public readonly defaultParams: StrategyParams = { threshold: 0.15, profitBasedTrailingStopLoss: 0.3, startStreak: 0 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    threshold: { min: 0.1, max: 0.2, step: 0.05 },
    profitBasedTrailingStopLoss: { min: 0.1, max: 0.3, step: 0.05 },
    startStreak: { min: 0, max: 0, step: 1 },
  };

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    const bar: Bar = bars[bars.length - 1];

    state.threshold ??= params.threshold;
    state.profitBasedTrailingStopLoss ??= params.profitBasedTrailingStopLoss;
    state.minDrop ??= 0.25;
    state.streak ??= params.startStreak;
    state.peak ??= bar.prices.close;
    state.low ??= bar.prices.close;
    state.isActive ??= false;
    state.isTrailing ??= false;

    const action: Action = this.getAction(bar, state);

    switch (action) {
      case Action.Buy:
        this.buy(bar, state);
        break;
      case Action.StartTrail:
        this.startTrail(bar, state);
        break;
      case Action.Exit:
        this.exit(bar, state, params.startStreak);
        break;
      case Action.SetHigh:
        this.setHigh(bar, state);
        break;
    }
  }

  /**
   * 1. wait until drop of minDrop, then buy
   * 2. if further drops, buy exponentially more
   * 3. if increase from lowest drop sufficient, exit position
   * 4. back to 1.
   */
  private getAction(bar: Bar, state: any): Action {
    if (this.isExit(bar, state)) {
      return Action.Exit;
    }

    if (this.isBuy(bar, state)) {
      return Action.Buy;
    }

    if (this.isStartTrail(bar, state)) {
      return Action.StartTrail;
    }

    if (this.isSetHigh(bar, state)) {
      return Action.SetHigh;
    }

    return Action.Skip;
  }

  private isBuy(bar: Bar, state: any): boolean {
    const close: number = bar.prices.close;
    const diffFromPeak: number = (state.peak - close) / state.peak;
    const excess: number = diffFromPeak - state.minDrop;
    const thresholdMultiple: number = excess / state.threshold;
    const minDropReached: boolean = diffFromPeak > state.minDrop; // minimum drop to start buying
    const isBuy: boolean = thresholdMultiple > state.streak; // e.g. multiple of threshold = 2, streak = 1 -> buy again
    return minDropReached && isBuy;
  }

  private isStartTrail(bar: Bar, state: any): boolean {
    if (state.isTrailing) return false;

    const close: number = bar.prices.close;
    const diffFromLow: number = (close - state.low) / state.low;
    const diffFromLowSufficient: boolean = diffFromLow > 2 * state.threshold;
    return state.isActive && diffFromLowSufficient;
  }

  private isExit(bar: Bar, state: any): boolean {
    if (!state.isActive || !state.isTrailing) return false;

    const close: number = bar.prices.close;
    const diffFromPeak: number = (state.peak - close) / state.peak;
    const diffPeakLow: number = (state.peak - state.low) / state.peak;
    const stopLossReached: boolean = diffFromPeak / diffPeakLow > state.profitBasedTrailingStopLoss; // stop loss as percentage of current profit
    return stopLossReached;
  }

  private isSetHigh(bar: Bar, state: any): boolean {
    const close: number = bar.prices.close;
    return (!state.isActive || state.isTrailing) && close > state.peak;
  }

  private buy(bar: Bar, state: any) {
    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;

    signals.push({
      signal: Signal.Buy,
      size: Math.pow(2, state.streak), // start at 2^0
      price: closePrice,
    });

    state.streak++;
    state.isActive = true;
    state.low = bar.prices.close;
    state.barDone = true;
  }

  private startTrail(bar: Bar, state: any) {
    state.isTrailing = true;
    state.peak = bar.prices.close;
  }

  private setHigh(bar: Bar, state: any) {
    state.peak = bar.prices.close;
  }

  private exit(bar: Bar, state: any, startStreak: number) {
    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;

    signals.push({
      signal: Signal.ExitAll,
      price: closePrice,
    });

    state.streak = startStreak;
    state.isActive = false;
    state.isTrailing = false;
    state.peak = bar.prices.close;
    state.barDone = true;
  }
}
