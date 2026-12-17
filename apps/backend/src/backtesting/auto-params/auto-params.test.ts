import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';
import AutoParams from './auto-params';

describe('auto params', () => {
  it('searches every value of each range, so a range with equal min and max keeps its param fixed', () => {
    const tickers: Bar[][] = [[createBar(0), createBar(1)]];
    const autoParamsRanges = { periodEntry: { min: 50, max: 60, step: 10 }, periodExit: { min: 80, max: 80, step: 1 } };
    const combos = 2;
    const signalAndBacktestPasses: number = combos * 2 + 1;

    expect(new AutoParams().countSteps(tickers, autoParamsRanges)).toBe(signalAndBacktestPasses * tickers[0].length);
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
