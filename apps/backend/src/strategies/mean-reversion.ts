import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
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

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    const closePrice: number = bars.closePrices.at(bars.index);

    state.threshold ??= params.threshold;
    state.profitBasedTrailingStopLoss ??= params.profitBasedTrailingStopLoss;
    state.minDrop ??= 0.25;
    state.streak ??= params.startStreak;
    state.peak ??= closePrice;
    state.low ??= closePrice;
    state.isActive ??= false;
    state.isTrailing ??= false;

    const action: Action = this.getAction(closePrice, state);

    switch (action) {
      case Action.Buy:
        this.buy(bars, state);
        break;
      case Action.StartTrail:
        this.startTrail(closePrice, state);
        break;
      case Action.Exit:
        this.exit(bars, state, params.startStreak);
        break;
      case Action.SetHigh:
        this.setHigh(closePrice, state);
        break;
    }
  }

  /**
   * 1. wait until drop of minDrop, then buy
   * 2. if further drops, buy exponentially more
   * 3. if increase from lowest drop sufficient, exit position
   * 4. back to 1.
   */
  private getAction(closePrice: number, state: any): Action {
    if (this.isExit(closePrice, state)) {
      return Action.Exit;
    }

    if (this.isBuy(closePrice, state)) {
      return Action.Buy;
    }

    if (this.isStartTrail(closePrice, state)) {
      return Action.StartTrail;
    }

    if (this.isSetHigh(closePrice, state)) {
      return Action.SetHigh;
    }

    return Action.Skip;
  }

  private isBuy(closePrice: number, state: any): boolean {
    const diffFromPeak: number = (state.peak - closePrice) / state.peak;
    const excess: number = diffFromPeak - state.minDrop;
    const thresholdMultiple: number = excess / state.threshold;
    const minDropReached: boolean = diffFromPeak > state.minDrop; // minimum drop to start buying
    const isBuy: boolean = thresholdMultiple > state.streak; // e.g. multiple of threshold = 2, streak = 1 -> buy again
    return minDropReached && isBuy;
  }

  private isStartTrail(closePrice: number, state: any): boolean {
    if (state.isTrailing) return false;

    const diffFromLow: number = (closePrice - state.low) / state.low;
    const diffFromLowSufficient: boolean = diffFromLow > 2 * state.threshold;
    return state.isActive && diffFromLowSufficient;
  }

  private isExit(closePrice: number, state: any): boolean {
    if (!state.isActive || !state.isTrailing) return false;

    const diffFromPeak: number = (state.peak - closePrice) / state.peak;
    const diffPeakLow: number = (state.peak - state.low) / state.peak;
    const stopLossReached: boolean = diffFromPeak / diffPeakLow > state.profitBasedTrailingStopLoss; // stop loss as percentage of current profit
    return stopLossReached;
  }

  private isSetHigh(closePrice: number, state: any): boolean {
    return (!state.isActive || state.isTrailing) && closePrice > state.peak;
  }

  private buy(bars: Bars, state: any) {
    const closePrice: number = bars.closePrices.at(bars.index);

    bars.addSignal({
      signal: Signal.Buy,
      size: Math.pow(2, state.streak), // start at 2^0
      price: closePrice,
    });

    state.streak++;
    state.isActive = true;
    state.low = closePrice;
    state.barDone = true;
  }

  private startTrail(closePrice: number, state: any) {
    state.isTrailing = true;
    state.peak = closePrice;
  }

  private setHigh(closePrice: number, state: any) {
    state.peak = closePrice;
  }

  private exit(bars: Bars, state: any, startStreak: number) {
    const closePrice: number = bars.closePrices.at(bars.index);

    bars.addSignal({
      signal: Signal.ExitAll,
      price: closePrice,
    });

    state.streak = startStreak;
    state.isActive = false;
    state.isTrailing = false;
    state.peak = closePrice;
    state.barDone = true;
  }
}
