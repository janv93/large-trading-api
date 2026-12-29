import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Signal, StrategyParams } from '@shared';
import { AutoParamsTickerMetrics } from '@interfaces';
import AutoParams from '../../../src/backtesting/auto-params/auto-params';
import { createBarRow, createBars } from '../../bar-helpers';

describe('auto params', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('searches every value of each range, so a range with equal min and max keeps its param fixed', () => {
    const AUTO_PARAMS_RANGES = { periodEntry: { min: 50, max: 60, step: 10 }, periodExit: { min: 80, max: 80, step: 1 } };

    expect(new AutoParams().getCombinations(AUTO_PARAMS_RANGES)).toEqual([
      { periodEntry: 50, periodExit: 80 },
      { periodEntry: 60, periodExit: 80 },
    ]);
  });

  it.each([
    { range: { min: 5, max: 10, step: 3 }, count: 2 },
    { range: { min: 10, max: 30, step: 5 }, count: 5 },
    { range: { min: 0.1, max: 0.28, step: 0.1 }, count: 2 },
    { range: { min: 0.1, max: 0.7, step: 0.1 }, count: 7 },
    { range: { min: 0.1, max: 0.3, step: 0.05 }, count: 5 },
  ])('searches $count values of the range $range, the last at or below its max', ({ range, count }) => {
    expect(new AutoParams().getCombinations({ param: range })).toHaveLength(count);
  });

  it('keeps combination order and runs once when there are no params', () => {
    const autoParams = new AutoParams();

    const combinations: StrategyParams[] = autoParams.getCombinations({
      periodEntry: { min: 5, max: 10, step: 5 },
      periodExit: { min: 20, max: 30, step: 10 },
    });

    expect(combinations).toEqual([
      { periodEntry: 5, periodExit: 20 },
      { periodEntry: 5, periodExit: 30 },
      { periodEntry: 10, periodExit: 20 },
      { periodEntry: 10, periodExit: 30 },
    ]);

    expect(autoParams.getCombinations({})).toEqual([{}]);
  });

  it.each([
    { includeTradingCosts: false, sqrtProfit: 2, sharpe: 2 },
    { includeTradingCosts: true, sqrtProfit: -1, sharpe: -1 / 3 },
  ])('measures the profit with trading costs only if they are included (%j)', ({ includeTradingCosts, sqrtProfit, sharpe }) => {
    const bars: Bars = createBars([0, 1, 2].map((i) => createBarRow(i * 60_000, 100)));
    bars.signals.set(0, [{ signal: Signal.Buy, price: 100, size: 1 }]);
    [0, 1, 4].forEach((profit: number, i: number) => bars.profitsWithoutCosts.set(i, profit));
    [0, -2, -1].forEach((profit: number, i: number) => bars.profitsWithCosts.set(i, profit));

    const tickerMetrics: AutoParamsTickerMetrics = AutoParams.calcTickerMetrics(bars, includeTradingCosts);

    expect(tickerMetrics).toEqual({ sqrtProfit, sharpe: expect.closeTo(sharpe), signalCount: 1 });
  });

  it('picks the params with the highest score, and the first of them when several score the same', () => {
    const combinations: StrategyParams[] = [{ period: 1 }, { period: 2 }, { period: 3 }];
    const tickerMetrics: AutoParamsTickerMetrics[][] = [
      [{ sqrtProfit: 0.5, sharpe: 1, signalCount: 1 }],
      [{ sqrtProfit: 2, sharpe: 1, signalCount: 1 }],
      [{ sqrtProfit: 2, sharpe: 1, signalCount: 1 }],
    ];

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const bestParams: StrategyParams = new AutoParams().getBestParams(combinations, tickerMetrics);
    expect(bestParams).toEqual({ period: 2 });
  });
});
