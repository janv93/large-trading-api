import { Bars, Indicator, NumberColumn, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import { stepEma } from '../patterns/indicators/ema';

export default class Ema extends Strategy {
  public readonly defaultParams: StrategyParams = { periodEntry: 80, periodExit: 80 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    periodEntry: { min: 50, max: 200, step: 10 },
    periodExit: { min: 50, max: 200, step: 10 },
  };

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    stepEma(bars, params.periodEntry);
    stepEma(bars, params.periodExit);

    const i: number = bars.index;
    const entryEmas: NumberColumn = bars.getIndicator(Indicator.Ema, params.periodEntry);
    const exitEmas: NumberColumn = bars.getIndicator(Indicator.Ema, params.periodExit);
    if (!entryEmas.has(i - 2) || !exitEmas.has(i - 2)) return;

    const closePrice: number = bars.closePrices.at(i);
    const moveEntry = entryEmas.at(i) - entryEmas.at(i - 1) > 0 ? 'up' : 'down';
    const moveExit = exitEmas.at(i) - exitEmas.at(i - 1) > 0 ? 'up' : 'down';
    const previousMoveEntry = entryEmas.at(i - 1) - entryEmas.at(i - 2) > 0 ? 'up' : 'down';
    const previousMoveExit = exitEmas.at(i - 1) - exitEmas.at(i - 2) > 0 ? 'up' : 'down';
    const momentumSwitchEntry = moveEntry !== previousMoveEntry;
    const momentumSwitchExit = moveExit !== previousMoveExit;

    if (state.positionActive && momentumSwitchExit && previousMoveEntry !== moveExit) {
      bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
      state.positionActive = false;
      state.barDone = true;
    }

    if (!state.positionActive && momentumSwitchEntry) {
      if (moveEntry === 'up') {
        bars.addSignal({ signal: Signal.Buy, size: 1, price: closePrice });
        state.positionActive = true;
        state.barDone = true;
      } else if (moveEntry === 'down') {
        bars.addSignal({ signal: Signal.Sell, size: 1, price: closePrice });
        state.positionActive = true;
        state.barDone = true;
      }
    }
  }
}
