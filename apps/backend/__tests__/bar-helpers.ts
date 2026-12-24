import { BacktestSignal, Bar, BarPrices, Bars, Exchange, ExchangeSymbol, NumberColumn, Timeframe } from '@shared';

const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };

export function createBars(
  rows: (Bar & { signals?: BacktestSignal[] })[] = [],
  exchangeSymbol: ExchangeSymbol = BTCUSDT,
  timeframe: Timeframe = Timeframe._1Minute,
): Bars {
  const bars = new Bars(exchangeSymbol, timeframe);

  rows.forEach(({ signals, ...bar }) => {
    bars.add(bar);
    signals?.forEach((signal: BacktestSignal) => bars.addSignal(signal));
  });

  return bars;
}

export function createBar(openTime: number, price: number): Bar {
  return { openTime, prices: createPrices(price), volume: 100, fundingRate: 0 };
}

export function createPrices(price: number): BarPrices {
  return { open: price, high: price, low: price, close: price };
}

export function getRows(bars: Bars): Bar[] {
  return bars.getIndices().map((i) => bars.getBar(i));
}

export function getOpenTimes(bars: Bars): number[] {
  return bars.openTimes.slice(0, bars.count);
}

export function getValue(column: NumberColumn, i: number): number | undefined {
  return column.has(i) ? column.at(i) : undefined;
}
