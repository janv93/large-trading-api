import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

export default class RandomUnequalTpSl extends Strategy {
  public readonly defaultParams: StrategyParams = { slVolatilityFactor: 2, tpFactorOfSl: 5 };

  public readonly defaultAutoParamsRanges: StrategyParamRanges = {
    slVolatilityFactor: { min: 1, max: 3, step: 0.5 },
    tpFactorOfSl: { min: 0.5, max: 3, step: 0.5 },
  };

  private readonly BARS_PER_ENTRY = 20;

  public stepSetSignals(bars: Bars, state: any, { slVolatilityFactor, tpFactorOfSl }: StrategyParams): void {
    const entryNumber: number = bars.index / this.BARS_PER_ENTRY;

    if (Number.isInteger(entryNumber)) {
      bars.addSignal({
        signal: entryNumber % 2 === 0 ? Signal.Buy : Signal.Sell,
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
