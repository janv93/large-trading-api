import { Bars, StrategyParamRanges, StrategyParams } from '@shared';
import { StrategyState } from '@interfaces';
import Base from './base';

export default abstract class Strategy extends Base {
  public abstract readonly defaultParams: StrategyParams;
  public abstract readonly defaultAutoParamsRanges: StrategyParamRanges;

  public abstract stepSetSignals(bars: Bars, state: StrategyState, params: StrategyParams): void | Promise<void>;

  public async setSignalsForAllBars(bars: Bars, params: StrategyParams, onStepDone: () => void): Promise<void> {
    const state: StrategyState = {};
    bars.restart();

    while (bars.next()) {
      const step: void | Promise<void> = this.stepSetSignals(bars, state, params);
      if (step) await step;
      onStepDone();
    }
  }
}
