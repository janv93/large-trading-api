import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import { getAlternatingSignal } from '@utils';
import Strategy from '../strategy';

export default class RandomUnequalTpSl extends Strategy {
  public readonly defaultParams: StrategyParams = { slVolatilityFactor: 2, tpFactorOfSl: 5 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    slVolatilityFactor: { min: 1, max: 3, step: 0.5 },
    tpFactorOfSl: { min: 0.5, max: 3, step: 0.5 },
  };

  public stepSetSignals(bars: Bars, state: any, { slVolatilityFactor, tpFactorOfSl }: StrategyParams): void {
    const signal: Signal | undefined = getAlternatingSignal(bars.index);

    if (signal) {
      bars.addSignal({
        signal,
        size: 1,
        price: bars.closePrices.at(bars.index),
        positionExitTrigger: {
          tpSl: { takeProfit: slVolatilityFactor * tpFactorOfSl, stopLoss: slVolatilityFactor, asVolatilityFactor: true },
        },
      });
    }

    state.barDone = true;
  }
}
