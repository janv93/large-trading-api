import { describe, expect, it } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, Indicator, Signal, Timeframe, decodeBars, encodeBars } from '@shared';
import { createBar, createBars, getRows, getValue } from '../bar-helpers';

describe('bars encoding', () => {
  it.each([
    { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Iex },
    { exchange: Exchange.Binance, symbol: 'BTCUSDT' },
    { exchange: Exchange.Binance, symbol: '币安人生USDT' },
  ])('keeps everything of the bars of $symbol', (exchangeSymbol) => {
    const BUY = { signal: Signal.Buy, price: 0.1 + 0.2, size: 1 };
    const rows = [createBar(0, 0.1), { ...createBar(3_600_000, 1 / 3), tradeCount: 0, fundingRate: -0.0001, signals: [BUY] }];
    const bars: Bars = createBars(rows, exchangeSymbol, Timeframe._1Hour);
    bars.getIndicator(Indicator.Ema, 5).set(1, 1.5);
    bars.getIndicator(Indicator.Ema, 10).set(1, 2.5);
    const decodedBars: Bars = decodeBars(encodeBars(bars));

    const { exchange, symbol, feed, timeframe, count, index } = decodedBars;

    expect({ exchange, symbol, feed, timeframe, count, index }).toEqual({
      ...exchangeSymbol,
      timeframe: Timeframe._1Hour,
      count: 2,
      index: 1,
    });

    expect(getRows(decodedBars)).toEqual(getRows(bars));
    expect([decodedBars.getSignals(0), decodedBars.getSignals(1)]).toEqual([[], [BUY]]);
    expect([5, 10].map((period) => getValue(decodedBars.getIndicator(Indicator.Ema, period), 0))).toEqual([undefined, undefined]);
    expect([5, 10].map((period) => getValue(decodedBars.getIndicator(Indicator.Ema, period), 1))).toEqual([1.5, 2.5]);
    expect(decodedBars.getChangedIndices(bars)).toEqual([]);
  });

  it('encodes a ticker without bars', () => {
    const decodedBars: Bars = decodeBars(encodeBars(createBars()));

    expect([decodedBars.symbol, decodedBars.count, decodedBars.next()]).toEqual(['BTCUSDT', 0, false]);
  });

  it('leaves the encoded bytes, which all workers share, unchanged when the decoded bars change', () => {
    const encodedBars: Uint8Array = encodeBars(createBars([createBar(0, 10)]));
    const encodedCopy: Uint8Array = encodedBars.slice();
    const bars: Bars = decodeBars(encodedBars);
    bars.add(createBar(60_000, 11));
    bars.closePrices.set(0, 5);

    expect(bars.closePrices.slice(0, 2)).toEqual([5, 11]);
    expect(encodedBars).toEqual(encodedCopy);
  });
});
