import { BacktestSignal, Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import { stepMacd } from '../patterns/indicators/macd';

export default class Macd extends Strategy {
  public readonly defaultParams: StrategyParams = { fast: 12, slow: 26, signal: 9 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    fast: { min: 8, max: 16, step: 2 },
    slow: { min: 20, max: 30, step: 2 },
    signal: { min: 7, max: 11, step: 1 },
  };

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    stepMacd(bars, params.fast, params.slow, params.signal);

    const bar: Bar = bars[bars.length - 1];
    const macd = bar.indicators?.macd;
    const histogramOneAgo: number | undefined = bars.at(-2)?.indicators?.macd?.histogram;
    const histogramTwoAgo: number | undefined = bars.at(-3)?.indicators?.macd?.histogram;
    if (!macd || [histogramOneAgo, histogramTwoAgo].includes(undefined)) return;

    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;
    const histogram: number = macd.histogram;
    const move = histogram - histogramOneAgo! > 0 ? 'up' : 'down';
    const previousMove = histogramOneAgo! - histogramTwoAgo! > 0 ? 'up' : 'down';
    const momentumSwitch = move !== previousMove;

    if (momentumSwitch) {
      if (!state.positionActive) {
        if (move === 'down' && histogram > 0) {
          if (histogram > 0.003) {
            signals.push({ signal: Signal.ExitAll, price: closePrice });
            signals.push({ signal: Signal.Sell, size: 1, price: closePrice });
            state.positionActive = true;
            state.positionActiveType = Signal.Sell;
            state.barDone = true;
          }
        } else if (move === 'up' && histogram < 0) {
          if (histogram < -0.003) {
            signals.push({ signal: Signal.ExitAll, price: closePrice });
            signals.push({ signal: Signal.Buy, size: 1, price: closePrice });
            state.positionActive = true;
            state.positionActiveType = Signal.Buy;
            state.barDone = true;
          }
        }
      } else {
        if ((state.positionActiveType === Signal.Sell && histogram < 0) || (state.positionActiveType === Signal.Buy && histogram > 0)) {
          signals.push({ signal: Signal.ExitAll, price: closePrice });
          state.positionActive = false;
          state.barDone = true;
        }
      }
    }
  }
}
