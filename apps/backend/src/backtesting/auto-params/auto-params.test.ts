import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';
import AutoParams from './auto-params';

describe('auto params', () => {
  it('searches every value of each range, so a range with equal min and max keeps its param fixed', () => {
    const tickers: Bar[][] = [[createBar(0), createBar(1)]];
    const AUTO_PARAMS_RANGES = { periodEntry: { min: 50, max: 60, step: 10 }, periodExit: { min: 80, max: 80, step: 1 } };
    const COMBO_COUNT = 2;
    const SIGNAL_AND_BACKTEST_PASSES: number = COMBO_COUNT * 2;

    expect(new AutoParams().countSteps(tickers, AUTO_PARAMS_RANGES)).toBe(SIGNAL_AND_BACKTEST_PASSES * tickers[0].length);
  });

  it.each([
    { range: { min: 5, max: 10, step: 3 }, count: 2 },
    { range: { min: 10, max: 30, step: 5 }, count: 5 },
    { range: { min: 0.1, max: 0.28, step: 0.1 }, count: 2 },
    { range: { min: 0.1, max: 0.7, step: 0.1 }, count: 7 },
    { range: { min: 0.1, max: 0.3, step: 0.05 }, count: 5 },
  ])('searches $count values of the range $range, the last at or below its max', ({ range, count }) => {
    const tickers: Bar[][] = [[createBar(0)]];
    const signalAndBacktestPasses: number = count * 2;

    expect(new AutoParams().countSteps(tickers, { param: range })).toBe(signalAndBacktestPasses);
  });
});

function createBar(openTime: number): Bar {
  return {
    symbol: 'AAPL',
    exchange: Exchange.Alpaca,
    timeframe: Timeframe._1Hour,
    times: { open: openTime },
    prices: { open: 10, high: 10, low: 10, close: 10 },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}
