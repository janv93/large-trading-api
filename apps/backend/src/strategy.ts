import { Bar, StrategyParamRanges, StrategyParams } from '@shared';
import { StrategyState } from '@interfaces';
import Base from './base';

export default abstract class Strategy extends Base {
  public abstract readonly defaultParams: StrategyParams;
  public abstract readonly defaultAutoParamsRanges: StrategyParamRanges;

  public abstract stepSetSignals(bars: Bar[], state: StrategyState, params: StrategyParams): void | Promise<void>;
}
