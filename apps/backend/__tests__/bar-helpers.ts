import { BacktestSignal, BarPrices, Bars, Exchange, ExchangeSymbol, NumberColumn, Timeframe } from '@shared';

const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };

export function createBars(rows: any[] = [], exchangeSymbol: ExchangeSymbol = BTCUSDT, timeframe: Timeframe = Timeframe._1Minute): Bars {
  const bars = new Bars(exchangeSymbol, timeframe);

  rows.forEach(({ openTime, prices, volume, tradeCount, fundingRate, signals }) => {
    bars.add(openTime, prices, volume, tradeCount);
    bars.fundingRates.set(bars.index, fundingRate);
    signals?.forEach((signal: BacktestSignal) => bars.addSignal(signal));
  });

  return bars;
}

export function createBarRow(openTime: number, price: number): any {
  return { openTime, prices: createPrices(price), volume: 100, fundingRate: 0 };
}

export function createPrices(price: number): BarPrices {
  return { open: price, high: price, low: price, close: price };
}

export function getRows(bars: Bars): any[] {
  return bars.getIndices().map((i) => ({
    openTime: bars.openTimes.at(i),
    prices: bars.getPrices(i),
    volume: bars.volumes.at(i),
    tradeCount: getValue(bars.tradeCounts, i),
    fundingRate: bars.fundingRates.at(i),
  }));
}

export function getOpenTimes(bars: Bars): number[] {
  return bars.openTimes.slice(0, bars.lengthAtIndex);
}

export function getValue(column: NumberColumn, i: number): number | undefined {
  return column.has(i) ? column.at(i) : undefined;
}
