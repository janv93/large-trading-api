import { BacktestSignal, Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import { stepRsi } from '../patterns/indicators/rsi';

export default class Rsi extends Strategy {
  public readonly defaultParams: StrategyParams = { length: 7 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { length: { min: 5, max: 15, step: 5 } };

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    stepRsi(bars, params.length);

    const bar: Bar = bars[bars.length - 1];
    const rsiValue: number | undefined = bar.indicators?.rsi?.value;
    if (rsiValue === undefined) return;

    const RSI_THRESHOLD_HIGH = 60;
    const RSI_THRESHOLD_LOW = 40;

    if (state.lastSignal !== Signal.Sell && rsiValue > RSI_THRESHOLD_HIGH) {
      this.reversePosition(bar, state, Signal.Sell);
    } else if (state.lastSignal !== Signal.Buy && rsiValue < RSI_THRESHOLD_LOW) {
      this.reversePosition(bar, state, Signal.Buy);
    }
  }

  private reversePosition(bar: Bar, state: any, signal: Signal): void {
    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;
    signals.push({ signal: Signal.ExitAll, price: closePrice });
    signals.push({ signal, size: 1, price: closePrice });
    state.lastSignal = signal;
    state.barDone = true;
  }
}
