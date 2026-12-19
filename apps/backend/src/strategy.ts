import { Bar, StrategyParamRanges, StrategyParams } from '@shared';
import { StrategyState } from '@interfaces';
import Base from './base';

export default abstract class Strategy extends Base {
  public abstract readonly defaultParams: StrategyParams;
  public abstract readonly defaultAutoParamsRanges: StrategyParamRanges;

  public abstract stepSetSignals(bars: Bar[], state: StrategyState, params: StrategyParams): void | Promise<void>;

  public async setSignalsForAllBars(bars: Bar[], params: StrategyParams, onStepDone: () => void | Promise<void>): Promise<void> {
    const state: StrategyState = {};
    const window: Bar[] = []; // grown by push, a slice per bar would copy the whole prefix and make the run quadratic

    for (const bar of bars) {
      window.push(bar);
      await this.stepSetSignals(window, state, params);
      await onStepDone();
    }
  }
}
