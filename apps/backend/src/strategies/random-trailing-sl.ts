import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import { calcAverageAbsoluteRelativeChange, getAlternatingSignal } from '@utils';
import Strategy from '../strategy';

export default class RandomTrailingSl extends Strategy {
  public readonly defaultParams: StrategyParams = { percentOfProfit: 0.5 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { percentOfProfit: { min: 0.1, max: 0.7, step: 0.1 } };

  public stepSetSignals(bars: Bars, state: any, { percentOfProfit }: StrategyParams): void {
    const signal: Signal | undefined = getAlternatingSignal(bars.index);

    if (signal) {
      const PERIOD = 100;
      const recentCloses: number[] = bars.closePrices.slice(Math.max(0, bars.index + 1 - PERIOD), bars.index + 1);
      const averagePriceChange: number = calcAverageAbsoluteRelativeChange(recentCloses);

      bars.addSignal({
        signal,
        size: 1,
        price: bars.closePrices.at(bars.index),
        positionExitTrigger: { tSl: { stopLoss: averagePriceChange * 2, percentOfProfit } },
      });
    }

    state.barDone = true;
  }
}
