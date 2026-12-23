import { describe, expect, it } from '@jest/globals';
import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import { createBars, createSharedTicker } from '../../../src/backtesting/backtest-pool/shared-ticker';

describe('shared ticker', () => {
  it('rebuilds the bars it was created from, with their keys in the order the database reads them', () => {
    const bars: Bar[] = [createBar(0, 12), createBar(60_000, undefined)];

    const rebuiltBars: Bar[] = createBars(createSharedTicker(bars));

    expect(JSON.stringify(rebuiltBars)).toBe(JSON.stringify(bars));
  });

  it('keeps the feed of a stock and leaves it out for other symbols', () => {
    const stockBars: Bar[] = [{ ...createBar(0, 12), exchange: Exchange.Alpaca, feed: AlpacaFeed.Iex }];

    expect(createBars(createSharedTicker(stockBars))[0].feed).toBe(AlpacaFeed.Iex);
    expect(createBars(createSharedTicker([createBar(0, 12)]))[0]).not.toHaveProperty('feed');
  });

  it('puts its values in shared memory, so workers read them without a copy', () => {
    expect(createSharedTicker([createBar(0, 12)]).barValues.buffer).toBeInstanceOf(SharedArrayBuffer);
  });
});

function createBar(openTime: number, numberOfTrades: number | undefined): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: openTime },
    prices: { open: 100.1, close: 100.2, high: 100.3, low: 99.9 },
    volume: 1.5,
    numberOfTrades,
    fundingRate: 0.0001,
    backtest: { signals: [] },
  };
}
