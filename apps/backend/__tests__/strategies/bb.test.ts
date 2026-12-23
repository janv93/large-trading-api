import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Signal, Timeframe } from '@shared';
import Bb from '../../src/strategies/bb';

describe('Bollinger Band strategy', () => {
  it.each([
    { previousClose: 496.5, close: 501.5, expectedSignals: [] },
    { previousClose: 496.5, close: 501.51, expectedSignals: [Signal.Sell] },
    { previousClose: 503.5, close: 498.5, expectedSignals: [] },
    { previousClose: 503.5, close: 498.49, expectedSignals: [Signal.Buy] },
  ])('signals only beyond the threshold at a close of $close', ({ previousClose, close, expectedSignals }) => {
    const PERIOD = 10;

    const bars: Bar[] = Array.from({ length: PERIOD }, (_, index) => {
      const price: number = index === PERIOD - 1 ? close : previousClose;

      return {
        symbol: 'SPY',
        exchange: Exchange.Alpaca,
        timeframe: Timeframe._1Minute,
        times: { open: index * 60_000 },
        prices: { open: price, high: price, low: price, close: price },
        volume: 0,
        fundingRate: 0,
        backtest: { signals: [] },
      };
    });

    new Bb().stepSetSignals(bars, {}, { period: PERIOD });
    expect(bars.at(-1)!.backtest.signals.map((s) => s.signal)).toEqual(expectedSignals);
  });
});
