import { describe, expect, it } from '@jest/globals';
import { Bars, Signal } from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import Backtester from '../../src/backtesting/backtester/backtester';
import RandomTrailingSl from '../../src/strategies/random-trailing-sl';
import { createBarRow, createBars, createPrices } from '../bar-helpers';
import { runStrategyOnAllBars } from '../strategy-helpers';

const PARAMS = { percentOfProfit: 0.5 };

const createAlternatingBars = (count: number): Bars =>
  createBars(Array.from({ length: count }, (_value, i) => createBarRow(i * 60_000, i % 2 === 0 ? 100 : 102)));

describe('random trailing sl strategy', () => {
  it('alternates between buy and sell every 20 bars', async () => {
    const bars: Bars = createAlternatingBars(70);

    await runStrategyOnAllBars(new RandomTrailingSl(), bars, PARAMS);

    expect(bars.signals.getIndices().map((i) => [i, ...bars.getSignals(i).map((s) => s.signal)])).toEqual([
      [0, Signal.Buy],
      [20, Signal.Sell],
      [40, Signal.Buy],
      [60, Signal.Sell],
    ]);
  });

  it.each([20, 21])('decides only once per bar with %i bars', (count) => {
    const state: StrategyState = {};

    new RandomTrailingSl().stepSetSignals(createAlternatingBars(count), state, PARAMS);

    expect(state.barDone).toBe(true);
  });

  it('measures the price change of the last 100 closes only', () => {
    const bars: Bars = createBars(Array.from({ length: 201 }, (_value, i) => createBarRow(i * 60_000, i < 101 && i % 2 === 0 ? 50 : 100)));

    new RandomTrailingSl().stepSetSignals(bars, {}, PARAMS);

    expect(bars.getSignals(200)[0].positionExitTrigger).toEqual({ tSl: { stopLoss: 0, percentOfProfit: 0.5 } });
  });

  it.each([
    { signal: Signal.Sell, index: 20, profitPrice: 80 },
    { signal: Signal.Buy, index: 40, profitPrice: 120 },
  ])('moves the stop loss of a $signal position to half of its profit', ({ signal, index, profitPrice }) => {
    const bars: Bars = createAlternatingBars(index + 1);
    const backtester = new Backtester();
    const backtesterState: BacktesterState = {};
    const profitDirection: number = signal === Signal.Buy ? 1 : -1;
    const averagePriceChange: number = (2 / 100 + 2 / 102) / 2;

    new RandomTrailingSl().stepSetSignals(bars, {}, PARAMS);
    backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

    expect(bars.getSignals(index)[0].signal).toBe(signal);
    expect(backtesterState.positions![0].entryPrice).toBe(100);
    expect(backtesterState.positions![0].takeProfitPrice).toBeUndefined();
    expect(backtesterState.positions![0].stopLossPrice).toBeCloseTo(100 - profitDirection * 100 * 2 * averagePriceChange);

    bars.add((index + 1) * 60_000, createPrices(profitPrice), 0);
    backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

    expect(backtesterState.positions![0].stopLossPrice).toBeCloseTo((100 + profitPrice) / 2);
  });
});
