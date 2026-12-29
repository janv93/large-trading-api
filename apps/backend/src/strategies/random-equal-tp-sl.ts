import { Bars, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import RandomUnequalTpSl from './random-unequal-tp-sl';

export default class RandomEqualTpSl extends Strategy {
  public readonly defaultParams: StrategyParams = {};
  public readonly defaultAutoParamsRanges: StrategyParamRanges = {};
  private randomUnequalTpSl = new RandomUnequalTpSl();

  public stepSetSignals(bars: Bars, state: any): void {
    this.randomUnequalTpSl.stepSetSignals(bars, state, { slVolatilityFactor: 2, tpFactorOfSl: 1 });
  }
}
