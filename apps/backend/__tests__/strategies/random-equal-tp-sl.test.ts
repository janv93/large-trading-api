import { describe, expect, it } from '@jest/globals';
import { Bars, Signal } from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import Backtester from '../../src/backtesting/backtester/backtester';
import RandomEqualTpSl from '../../src/strategies/random-equal-tp-sl';
import { createBarRow, createBars } from '../bar-helpers';
import { runStrategyOnAllBars } from '../strategy-helpers';

const createAlternatingBars = (count: number): Bars =>
  createBars(Array.from({ length: count }, (_value, i) => createBarRow(i * 60_000, i % 2 === 0 ? 100 : 102)));

describe('random equal tp/sl strategy', () => {
  it('alternates between buy and sell every 20 bars', async () => {
    const bars: Bars = createAlternatingBars(70);

    await runStrategyOnAllBars(new RandomEqualTpSl(), bars, {});

    expect(bars.signals.getIndices().map((i) => [i, ...bars.getSignals(i).map((s) => s.signal)])).toEqual([
      [0, Signal.Buy],
      [20, Signal.Sell],
      [40, Signal.Buy],
      [60, Signal.Sell],
    ]);
  });

  it.each([20, 21])('decides only once per bar with %i bars', (count) => {
    const state: StrategyState = {};

    new RandomEqualTpSl().stepSetSignals(createAlternatingBars(count), state);

    expect(state.barDone).toBe(true);
  });

  it.each([
    { signal: Signal.Sell, index: 20 },
    { signal: Signal.Buy, index: 40 },
  ])('gives a $signal position the same distance to take profit and stop loss', ({ signal, index }) => {
    const bars: Bars = createAlternatingBars(index + 1);

    new RandomEqualTpSl().stepSetSignals(bars, {});
    const backtesterState: BacktesterState = {};
    new Backtester().stepCalcBacktestPerformance(bars, backtesterState, 0);

    const { entryPrice, takeProfitPrice, stopLossPrice } = backtesterState.positions![0];
    const profitDirection: number = signal === Signal.Buy ? 1 : -1;
    const volatilityPrice: number = (2 * 100) / 102;
    expect(bars.getSignals(index)[0].signal).toBe(signal);
    expect(entryPrice).toBe(100);
    expect(takeProfitPrice).toBeCloseTo(100 + profitDirection * 2 * volatilityPrice);
    expect(stopLossPrice).toBeCloseTo(100 - profitDirection * 2 * volatilityPrice);
  });
});
