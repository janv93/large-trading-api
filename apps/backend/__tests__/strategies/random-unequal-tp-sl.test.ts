import { describe, expect, it } from '@jest/globals';
import { Bars, Signal } from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import Backtester from '../../src/backtesting/backtester/backtester';
import RandomUnequalTpSl from '../../src/strategies/random-unequal-tp-sl';
import { createBarRow, createBars } from '../bar-helpers';
import { runStrategyOnAllBars } from '../strategy-helpers';

const createAlternatingBars = (count: number): Bars =>
  createBars(Array.from({ length: count }, (_value, i) => createBarRow(i * 60_000, i % 2 === 0 ? 100 : 102)));

describe('random unequal tp/sl strategy', () => {
  it('alternates between buy and sell every 20 bars', async () => {
    const bars: Bars = createAlternatingBars(70);

    await runStrategyOnAllBars(new RandomUnequalTpSl(), bars, { slVolatilityFactor: 3, tpFactorOfSl: 2 });

    expect(bars.signals.getIndices().map((i) => [i, ...bars.getSignals(i).map((s) => s.signal)])).toEqual([
      [0, Signal.Buy],
      [20, Signal.Sell],
      [40, Signal.Buy],
      [60, Signal.Sell],
    ]);
  });

  it.each([20, 21])('decides only once per bar with %i bars', (count) => {
    const state: StrategyState = {};

    new RandomUnequalTpSl().stepSetSignals(createAlternatingBars(count), state, { slVolatilityFactor: 3, tpFactorOfSl: 2 });

    expect(state.barDone).toBe(true);
  });

  it.each([
    { signal: Signal.Sell, index: 20 },
    { signal: Signal.Buy, index: 40 },
  ])('sets the take profit of a $signal position as a factor of its stop loss', ({ signal, index }) => {
    const bars: Bars = createAlternatingBars(index + 1);

    new RandomUnequalTpSl().stepSetSignals(bars, {}, { slVolatilityFactor: 3, tpFactorOfSl: 2 });
    const backtesterState: BacktesterState = {};
    new Backtester().stepCalcBacktestPerformance(bars, backtesterState, 0);

    const { entryPrice, takeProfitPrice, stopLossPrice } = backtesterState.positions![0];
    const profitDirection: number = signal === Signal.Buy ? 1 : -1;
    const volatilityPrice: number = (2 * 100) / 102;
    expect(bars.getSignals(index)[0].signal).toBe(signal);
    expect(entryPrice).toBe(100);
    expect(takeProfitPrice).toBeCloseTo(100 + profitDirection * 6 * volatilityPrice);
    expect(stopLossPrice).toBeCloseTo(100 - profitDirection * 3 * volatilityPrice);
  });
});
