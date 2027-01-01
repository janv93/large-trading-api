import { describe, expect, it } from '@jest/globals';
import { Bars, BacktestSignal, Signal, StrategyParams } from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import BacktestStepper from '../../src/backtesting/backtest-stepper';
import { createBarRow, createBars } from '../bar-helpers';

const COMMISSION = 0.001;
const PARAMS: StrategyParams = { size: 5 };
const ENTRY: BacktestSignal = { signal: Signal.Buy, size: 1, price: 100, uniqueIdentifier: 'entry' };
const EXIT: BacktestSignal = { signal: Signal.StopLoss, size: 1, price: 100 };

function createStepper(
  bars: Bars,
  calls: string[],
  stepSetSignals: (bars: Bars, state: StrategyState, params: StrategyParams) => void | Promise<void>,
): BacktestStepper {
  const strategy: any = {
    stepSetSignals: (currentBars: Bars, state: StrategyState, params: StrategyParams): void | Promise<void> => {
      calls.push('strategy');
      return stepSetSignals(currentBars, state, params);
    },
  };

  const backtester: any = {
    stepCalcBacktestPerformance: (currentBars: Bars, state: BacktesterState, commission: number): void => {
      expect(commission).toBe(COMMISSION);
      state.positions = [...(state.positions ?? []), {} as any];
      calls.push(`backtester ${state.positions.length}: ${currentBars.getSignals(currentBars.index).length} signals`);
    },
  };

  return new BacktestStepper(bars, strategy, backtester, PARAMS, COMMISSION);
}

function createTwoBars(): Bars {
  const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 100)]);
  bars.restart();
  bars.next();
  return bars;
}

describe('BacktestStepper', () => {
  it.each(['stepCompletedBar', 'stepTick'] as const)(
    'runs the strategy and then the backtester, and both keep their state, with %s',
    (step) => {
      const calls: string[] = [];
      const seenRuns: unknown[] = [];

      const backtestStepper: BacktestStepper = createStepper(createTwoBars(), calls, (_bars, state, params) => {
        state.runCount = (state.runCount ?? 0) + 1;
        seenRuns.push([state.runCount, params]);
      });

      expect(backtestStepper[step]()).toBeUndefined();
      expect(backtestStepper[step]()).toBeUndefined();

      expect(calls).toEqual(['strategy', 'backtester 1: 0 signals', 'strategy', 'backtester 2: 0 signals']);
      expect(seenRuns).toEqual([
        [1, PARAMS],
        [2, PARAMS],
      ]);
    },
  );

  it.each(['stepCompletedBar', 'stepTick'] as const)(
    'runs the backtester only after a strategy that takes time has set its signals, with %s',
    async (step) => {
      const calls: string[] = [];

      const backtestStepper: BacktestStepper = createStepper(createTwoBars(), calls, async (bars) => {
        await Promise.resolve();
        bars.addSignal(ENTRY);
      });

      await backtestStepper[step]();

      expect(calls).toEqual(['strategy', 'backtester 1: 1 signals']);
    },
  );

  it('runs only the backtester once the strategy is done with a bar, until the ticks of the next bar start', () => {
    const calls: string[] = [];
    const bars: Bars = createTwoBars();

    const backtestStepper: BacktestStepper = createStepper(bars, calls, (_bars, state) => {
      state.barDone = true;
    });

    backtestStepper.startTicksOfBar();
    backtestStepper.stepTick();
    backtestStepper.stepTick();
    bars.next();
    backtestStepper.startTicksOfBar();
    backtestStepper.stepTick();

    expect(calls).toEqual(['strategy', 'backtester 1: 0 signals', 'backtester 2: 0 signals', 'strategy', 'backtester 3: 0 signals']);
  });

  it('runs the strategy on every completed bar, even if it was done with the bar before', () => {
    const calls: string[] = [];
    const bars: Bars = createTwoBars();

    const backtestStepper: BacktestStepper = createStepper(bars, calls, (_bars, state) => {
      state.barDone = true;
    });

    backtestStepper.stepCompletedBar();
    bars.next();
    backtestStepper.stepCompletedBar();

    expect(calls).toEqual(['strategy', 'backtester 1: 0 signals', 'strategy', 'backtester 2: 0 signals']);
  });

  it('tells the strategy that a completed bar is not done yet, whether the bar before had ticks or was completed', () => {
    const seenBarDone: unknown[] = [];
    const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 100), createBarRow(120_000, 100)]);

    const backtestStepper: BacktestStepper = createStepper(bars, [], (_bars, state) => {
      seenBarDone.push(state.barDone);
      state.barDone = true;
    });

    bars.restart();
    bars.next();
    backtestStepper.startTicksOfBar();
    backtestStepper.stepTick();
    bars.next();
    backtestStepper.stepCompletedBar();
    bars.next();
    backtestStepper.stepCompletedBar();

    expect(seenBarDone).toEqual([false, false, false]);
  });

  it.each([false, true])('keeps a signal that several ticks give only once, with a strategy that takes time: %s', async (isAsync) => {
    const calls: string[] = [];
    const bars: Bars = createTwoBars();

    const backtestStepper: BacktestStepper = createStepper(bars, calls, (currentBars) => {
      currentBars.addSignal(ENTRY);
      if (isAsync) return Promise.resolve();
    });

    await backtestStepper.stepTick();
    bars.addSignal(EXIT);
    bars.addSignal(EXIT);
    await backtestStepper.stepTick();

    expect(bars.getSignals(0)).toEqual([ENTRY, EXIT, EXIT]);
    expect(calls).toEqual(['strategy', 'backtester 1: 1 signals', 'strategy', 'backtester 2: 3 signals']);
  });
});
