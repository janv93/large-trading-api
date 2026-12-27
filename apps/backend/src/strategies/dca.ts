import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

export default class Dca extends Strategy {
  public readonly defaultParams: StrategyParams = {};
  public readonly defaultAutoParamsRanges: StrategyParamRanges = {};

  public stepSetSignals(bars: Bars, state: any): void {
    const i: number = bars.index;

    if (i % 100 === 0) {
      bars.addSignal({
        signal: Signal.Buy,
        size: 1,
        price: bars.closePrices.at(i),
      });
    }

    state.barDone = true;
  }
}
