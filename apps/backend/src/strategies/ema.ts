import { BacktestSignal, Bar, Signal, getPeriodValue } from '@shared';
import Base from '../base';
import { stepEma } from '../patterns/indicators/ema';

export default class Ema extends Base {
  public stepSetSignals(bars: Bar[], state: any, params: any): void {
    const periodEntry = Number(params.periodEntry);
    const periodExit = Number(params.periodExit);
    stepEma(bars, periodEntry);
    stepEma(bars, periodExit);

    const bar: Bar = bars[bars.length - 1];
    const eEntry: number | undefined = getPeriodValue(bar.indicators?.ema, periodEntry);
    const eExit: number | undefined = getPeriodValue(bar.indicators?.ema, periodExit);
    const previousEmaEntry: number | undefined = getPeriodValue(bars.at(-2)?.indicators?.ema, periodEntry);
    const previousEmaExit: number | undefined = getPeriodValue(bars.at(-2)?.indicators?.ema, periodExit);
    const earlierEmaEntry: number | undefined = getPeriodValue(bars.at(-3)?.indicators?.ema, periodEntry);
    const earlierEmaExit: number | undefined = getPeriodValue(bars.at(-3)?.indicators?.ema, periodExit);

    if ([eEntry, eExit, previousEmaEntry, previousEmaExit, earlierEmaEntry, earlierEmaExit].includes(undefined)) return;

    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;
    const moveEntry = eEntry! - previousEmaEntry! > 0 ? 'up' : 'down';
    const moveExit = eExit! - previousEmaExit! > 0 ? 'up' : 'down';
    const previousMoveEntry = previousEmaEntry! - earlierEmaEntry! > 0 ? 'up' : 'down';
    const previousMoveExit = previousEmaExit! - earlierEmaExit! > 0 ? 'up' : 'down';
    const momentumSwitchEntry = moveEntry !== previousMoveEntry;
    const momentumSwitchExit = moveExit !== previousMoveExit;

    if (state.positionActive && momentumSwitchExit && previousMoveEntry !== moveExit) {
      signals.push({ signal: Signal.ExitAll, price: closePrice });
      state.positionActive = false;
      state.barDone = true;
    }

    if (!state.positionActive && momentumSwitchEntry) {
      if (moveEntry === 'up') {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Buy, size: 1, price: closePrice });
        state.positionActive = true;
        state.barDone = true;
      } else if (moveEntry === 'down') {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Sell, size: 1, price: closePrice });
        state.positionActive = true;
        state.barDone = true;
      }
    }
  }
}
