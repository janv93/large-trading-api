import { Bar, Signal, StrategyParamRanges, StrategyParams, getPeriodValue } from '@shared';
import Strategy from '../strategy';
import { stepEma } from '../patterns/indicators/ema';

export default class Ema extends Strategy {
  public readonly defaultParams: StrategyParams = { periodEntry: 80, periodExit: 80 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    periodEntry: { min: 50, max: 200, step: 10 },
    periodExit: { min: 50, max: 200, step: 10 },
  };

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    stepEma(bars, params.periodEntry);
    stepEma(bars, params.periodExit);

    const bar: Bar = bars[bars.length - 1];
    const entryEma: number | undefined = getPeriodValue(bar.indicators?.ema, params.periodEntry);
    const exitEma: number | undefined = getPeriodValue(bar.indicators?.ema, params.periodExit);
    const previousEmaEntry: number | undefined = getPeriodValue(bars.at(-2)?.indicators?.ema, params.periodEntry);
    const previousEmaExit: number | undefined = getPeriodValue(bars.at(-2)?.indicators?.ema, params.periodExit);
    const earlierEmaEntry: number | undefined = getPeriodValue(bars.at(-3)?.indicators?.ema, params.periodEntry);
    const earlierEmaExit: number | undefined = getPeriodValue(bars.at(-3)?.indicators?.ema, params.periodExit);

    if ([entryEma, exitEma, previousEmaEntry, previousEmaExit, earlierEmaEntry, earlierEmaExit].includes(undefined)) return;

    const closePrice: number = bar.prices.close;
    const moveEntry = entryEma! - previousEmaEntry! > 0 ? 'up' : 'down';
    const moveExit = exitEma! - previousEmaExit! > 0 ? 'up' : 'down';
    const previousMoveEntry = previousEmaEntry! - earlierEmaEntry! > 0 ? 'up' : 'down';
    const previousMoveExit = previousEmaExit! - earlierEmaExit! > 0 ? 'up' : 'down';
    const momentumSwitchEntry = moveEntry !== previousMoveEntry;
    const momentumSwitchExit = moveExit !== previousMoveExit;

    if (state.positionActive && momentumSwitchExit && previousMoveEntry !== moveExit) {
      bar.backtest.signals.push({ signal: Signal.ExitAll, price: closePrice });
      state.positionActive = false;
      state.barDone = true;
    }

    if (!state.positionActive && momentumSwitchEntry) {
      if (moveEntry === 'up') {
        bar.backtest.signals.push({ signal: Signal.Buy, size: 1, price: closePrice });
        state.positionActive = true;
        state.barDone = true;
      } else if (moveEntry === 'down') {
        bar.backtest.signals.push({ signal: Signal.Sell, size: 1, price: closePrice });
        state.positionActive = true;
        state.barDone = true;
      }
    }
  }
}
