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

    const rsiThresholdHigh = 60;
    const rsiThresholdLow = 40;
    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;

    if (state.lastSignal === Signal.Buy) {
      if (rsiValue > rsiThresholdHigh) {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Sell, size: 1, price: closePrice });
        state.lastSignal = Signal.Sell;
        state.barDone = true;
      }
    } else if (state.lastSignal === Signal.Sell) {
      if (rsiValue < rsiThresholdLow) {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Buy, size: 1, price: closePrice });
        state.lastSignal = Signal.Buy;
        state.barDone = true;
      }
    } else {
      if (rsiValue > rsiThresholdHigh) {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Sell, size: 1, price: closePrice });
        state.lastSignal = Signal.Sell;
        state.barDone = true;
      } else if (rsiValue < rsiThresholdLow) {
        signals.push({ signal: Signal.ExitAll, price: closePrice });
        signals.push({ signal: Signal.Buy, size: 1, price: closePrice });
        state.lastSignal = Signal.Buy;
        state.barDone = true;
      }
    }
  }
}
