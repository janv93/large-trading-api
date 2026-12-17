import { BacktestSignal, Bar, Signal, getPeriodValue } from '@shared';
import Base from '../base';
import { stepEma } from '../patterns/indicators/ema';

export default class Ema extends Base {
  public stepSetSignals(bars: Bar[], state: any, params: any): void {
    const periodOpen = Number(params.periodOpen);
    const periodExit = Number(params.periodExit);
    stepEma(bars, periodOpen);
    stepEma(bars, periodExit);

    const bar: Bar = bars[bars.length - 1];
    const eOpen: number | undefined = getPeriodValue(bar.indicators?.ema, periodOpen);
    const eExit: number | undefined = getPeriodValue(bar.indicators?.ema, periodExit);
    const previousEmaOpen: number | undefined = getPeriodValue(bars.at(-2)?.indicators?.ema, periodOpen);
    const previousEmaExit: number | undefined = getPeriodValue(bars.at(-2)?.indicators?.ema, periodExit);
    const earlierEmaOpen: number | undefined = getPeriodValue(bars.at(-3)?.indicators?.ema, periodOpen);
    const earlierEmaExit: number | undefined = getPeriodValue(bars.at(-3)?.indicators?.ema, periodExit);

    if ([eOpen, eExit, previousEmaOpen, previousEmaExit, earlierEmaOpen, earlierEmaExit].includes(undefined)) return;

    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;
    const moveOpen = eOpen! - previousEmaOpen! > 0 ? 'up' : 'down';
    const moveExit = eExit! - previousEmaExit! > 0 ? 'up' : 'down';
    const previousMoveOpen = previousEmaOpen! - earlierEmaOpen! > 0 ? 'up' : 'down';
    const previousMoveExit = previousEmaExit! - earlierEmaExit! > 0 ? 'up' : 'down';
    const momentumSwitchOpen = moveOpen !== previousMoveOpen;
    const momentumSwitchExit = moveExit !== previousMoveExit;

    if (state.positionOpen && momentumSwitchExit && previousMoveOpen !== moveExit) {
      signals.push({ signal: Signal.ExitAll, price: closePrice });
      state.positionOpen = false;
      state.barDone = true;
    }

    if (!state.positionOpen && momentumSwitchOpen) {
      if (moveOpen === 'up') {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Buy, size: 1, price: closePrice });
        state.positionOpen = true;
        state.barDone = true;
      } else if (moveOpen === 'down') {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Sell, size: 1, price: closePrice });
        state.positionOpen = true;
        state.barDone = true;
      }
    }
  }
}
