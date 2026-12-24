import { Bars, Indicator, NumberColumn, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import { stepMacd } from '../patterns/indicators/macd';

export default class Macd extends Strategy {
  public readonly defaultParams: StrategyParams = { fast: 12, slow: 26, signal: 9 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    fast: { min: 8, max: 16, step: 2 },
    slow: { min: 20, max: 30, step: 2 },
    signal: { min: 7, max: 11, step: 1 },
  };

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    stepMacd(bars, params.fast, params.slow, params.signal);

    const i: number = bars.index;
    const histograms: NumberColumn = bars.getIndicator(Indicator.MacdHistogram);
    if (!histograms.has(i - 2)) return;

    const closePrice: number = bars.closePrices.at(i);
    const histogram: number = histograms.at(i);
    const move = histogram - histograms.at(i - 1) > 0 ? 'up' : 'down';
    const previousMove = histograms.at(i - 1) - histograms.at(i - 2) > 0 ? 'up' : 'down';
    const momentumSwitch = move !== previousMove;

    if (momentumSwitch) {
      if (!state.positionActive) {
        if (move === 'down' && histogram > 0) {
          if (histogram > 0.003) {
            bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
            bars.addSignal({ signal: Signal.Sell, size: 1, price: closePrice });
            state.positionActive = true;
            state.positionActiveType = Signal.Sell;
            state.barDone = true;
          }
        } else if (move === 'up' && histogram < 0) {
          if (histogram < -0.003) {
            bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
            bars.addSignal({ signal: Signal.Buy, size: 1, price: closePrice });
            state.positionActive = true;
            state.positionActiveType = Signal.Buy;
            state.barDone = true;
          }
        }
      } else {
        if ((state.positionActiveType === Signal.Sell && histogram < 0) || (state.positionActiveType === Signal.Buy && histogram > 0)) {
          bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
          state.positionActive = false;
          state.barDone = true;
        }
      }
    }
  }
}
