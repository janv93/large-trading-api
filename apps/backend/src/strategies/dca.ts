import { Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

export default class Dca extends Strategy {
  public readonly defaultParams: StrategyParams = {};
  public readonly defaultAutoParamsRanges: StrategyParamRanges = {};

  public stepSetSignals(bars: Bar[], state: any): void {
    const i: number = bars.length - 1;

    if (i % 100 === 0) {
      const bar: Bar = bars[i];

      bar.backtest.signals.push({
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
      });
    }

    state.barDone = true;
  }
}
