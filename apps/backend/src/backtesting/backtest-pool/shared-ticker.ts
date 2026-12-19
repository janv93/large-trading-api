import { Bar } from '@shared';
import { BacktestPoolTicker } from '@interfaces';

const VALUES_PER_BAR = 8;

export function createSharedTicker(bars: Bar[]): BacktestPoolTicker {
  const { symbol, exchange, feed, timeframe } = bars[0];
  const barValues = new Float64Array(new SharedArrayBuffer(bars.length * VALUES_PER_BAR * Float64Array.BYTES_PER_ELEMENT));

  bars.forEach((bar: Bar, i: number) => {
    const { times, prices, volume, numberOfTrades, fundingRate } = bar;
    const values: number[] = [times.open, prices.open, prices.close, prices.high, prices.low, volume, numberOfTrades ?? NaN, fundingRate];
    barValues.set(values, i * VALUES_PER_BAR);
  });

  return { symbol, exchange, feed, timeframe, barValues };
}

export function countSharedTickerBars(ticker: BacktestPoolTicker): number {
  return ticker.barValues.length / VALUES_PER_BAR;
}

export function createBars(ticker: BacktestPoolTicker): Bar[] {
  const { symbol, exchange, feed, timeframe, barValues } = ticker;

  return Array.from({ length: countSharedTickerBars(ticker) }, (_, i: number) => {
    const [openTime, open, close, high, low, volume, numberOfTrades, fundingRate] = barValues.subarray(
      i * VALUES_PER_BAR,
      (i + 1) * VALUES_PER_BAR,
    );

    return {
      symbol,
      exchange,
      ...(feed ? { feed } : {}),
      timeframe,
      times: { open: openTime },
      prices: { open, close, high, low },
      volume,
      numberOfTrades: Number.isNaN(numberOfTrades) ? undefined : numberOfTrades,
      fundingRate,
      backtest: { signals: [] },
    };
  });
}
