import { Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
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

    const rsiThresholdHigh = 60;
    const rsiThresholdLow = 40;

    if (state.lastSignal !== Signal.Sell && rsiValue > rsiThresholdHigh) {
      this.reversePosition(bar, state, Signal.Sell);
    } else if (state.lastSignal !== Signal.Buy && rsiValue < rsiThresholdLow) {
      this.reversePosition(bar, state, Signal.Buy);
    }
  }

  private reversePosition(bar: Bar, state: any, signal: Signal.Buy | Signal.Sell): void {
    bar.backtest.signals.push({ signal: Signal.ExitAll, price: bar.prices.close });
    bar.backtest.signals.push({ signal, size: 1, price: bar.prices.close });
    state.lastSignal = signal;
    state.barDone = true;
  }
}
