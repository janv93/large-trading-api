import { BacktestSignal, Bars, StrategyParams } from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import { getUniqueSignals } from '@utils';
import Strategy from '../strategy';
import Backtester from './backtester/backtester';

export default class BacktestStepper {
  private readonly strategyState: StrategyState = {};
  private readonly backtesterState: BacktesterState = {};

  constructor(
    private readonly bars: Bars,
    private readonly strategy: Strategy,
    private readonly backtester: Backtester,
    private readonly params: StrategyParams,
    private readonly commission: number,
  ) {}

  public stepCompletedBar(): void | Promise<void> {
    this.strategyState.barDone = false;
    const strategyStep: void | Promise<void> = this.runStrategy();
    return strategyStep ? strategyStep.then(() => this.runBacktester()) : this.runBacktester();
  }

  public startTicksOfBar(): void {
    this.strategyState.barDone = false;
  }

  public stepTick(): void | Promise<void> {
    if (this.strategyState.barDone) return this.runBacktester();
    const strategyStep: void | Promise<void> = this.runStrategy();
    return strategyStep ? strategyStep.then(() => this.runBacktesterWithUniqueSignals()) : this.runBacktesterWithUniqueSignals();
  }

  private runStrategy(): void | Promise<void> {
    return this.strategy.stepSetSignals(this.bars, this.strategyState, this.params);
  }

  private runBacktesterWithUniqueSignals(): void {
    const signals: readonly BacktestSignal[] = this.bars.getSignals(this.bars.index);
    if (signals.length > 1) this.bars.signals.set(this.bars.index, getUniqueSignals(signals));
    this.runBacktester();
  }

  private runBacktester(): void {
    this.backtester.stepCalcBacktestPerformance(this.bars, this.backtesterState, this.commission);
  }
}
