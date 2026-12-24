import { Bars, Indicator, NumberColumn, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import { stepRsi } from '../patterns/indicators/rsi';

export default class Rsi extends Strategy {
  public readonly defaultParams: StrategyParams = { length: 7 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { length: { min: 5, max: 15, step: 5 } };

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    stepRsi(bars, params.length);

    const rsis: NumberColumn = bars.getIndicator(Indicator.Rsi);
    if (!rsis.has(bars.index)) return;

    const rsiValue: number = rsis.at(bars.index);
    const RSI_THRESHOLD_HIGH = 60;
    const RSI_THRESHOLD_LOW = 40;

    if (state.lastSignal !== Signal.Sell && rsiValue > RSI_THRESHOLD_HIGH) {
      this.reversePosition(bars, state, Signal.Sell);
    } else if (state.lastSignal !== Signal.Buy && rsiValue < RSI_THRESHOLD_LOW) {
      this.reversePosition(bars, state, Signal.Buy);
    }
  }

  private reversePosition(bars: Bars, state: any, signal: Signal): void {
    const closePrice: number = bars.closePrices.at(bars.index);
    bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
    bars.addSignal({ signal, size: 1, price: closePrice });
    state.lastSignal = signal;
    state.barDone = true;
  }
}
