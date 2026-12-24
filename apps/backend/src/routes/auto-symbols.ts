import { AlpacaFeed, Exchange, ExchangeSymbol } from '@shared';
import Run from '../backtesting/run';
import alpaca from '../exchanges/alpaca';
import binance from '../exchanges/binance';
import Coinmarketcap from '../other-apis/coinmarketcap';

const coinmarketcap = new Coinmarketcap();
const INDICES: string[] = ['SPY', 'QQQ', 'IWM', 'DAX'];

export async function getAutoSymbols(run: Run, rank: number): Promise<ExchangeSymbol[]> {
  const [stockSymbols, cryptoPairs] = await run.waitForAll([getTopStockSymbols(rank), getTopCryptoPairs(rank)]);
  const stocks: string[] = stockSymbols.concat(INDICES);
  return [
    ...stocks.map((symbol) => ({ exchange: Exchange.Alpaca, symbol, feed: AlpacaFeed.Sip })),
    ...cryptoPairs.map((pair) => ({ exchange: Exchange.Binance, symbol: pair })),
  ];
}

async function getTopStockSymbols(rank: number): Promise<string[]> {
  const mostActiveStocks: string[] = await alpaca.getMostActiveStocks(rank + INDICES.length);
  return mostActiveStocks.filter((symbol) => !INDICES.includes(symbol)).slice(0, rank);
}

async function getTopCryptoPairs(rank: number): Promise<string[]> {
  const cryptoSymbols: string[] = await coinmarketcap.getCryptosByMarketCap(rank);
  const availablePairs: string[] = await binance.getPairs();
  const pairs = binance.symbolsToPairs(cryptoSymbols, availablePairs);
  const uniquePairs = [...new Set(pairs)]; // different coins can have the same symbol
  return uniquePairs.filter((pair) => pair !== undefined).slice(0, rank);
}
