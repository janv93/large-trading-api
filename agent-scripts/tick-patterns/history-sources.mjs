import { getBars, getMinutesFromTrades } from './price-history.mjs';

const HEAVILY_TRADED_COINS = 'BTC ETH SOL XRP DOGE BNB ADA LINK AVAX LTC SUI BCH'.split(' ');
const OLD_COINS = [
  ...'BTC ETH SOL XRP DOGE BNB ADA LINK AVAX LTC BCH DOT TRX ETC XLM XMR DASH ZEC ATOM ALGO'.split(' '),
  ...'NEO THETA IOTA VET UNI AAVE NEAR FIL RUNE CRV XTZ ONT BAT QTUM IOST ZIL KNC ZRX COMP KAVA'.split(' '),
  ...'BAND RLC SNX YFI TRB SUSHI EGLD ENJ KSM RSR AXS ZEN SKL GRT 1INCH CHZ SAND ANKR'.split(' '),
];

export const HISTORY_SOURCES = [
  {
    smallBarsPerBarOfTimeframes: { '1m': 1, '5m': 5, '15m': 15, '30m': 30 },
    startDistance: 3,
    coins: HEAVILY_TRADED_COINS,
    getSmallBarsOfPeriods: (coin) => Promise.all(getTradeDates(coin).map((date) => getMinutesFromTrades(`${coin}USDT`, date))),
  },
  {
    smallBarsPerBarOfTimeframes: { '1h': 60, '2h': 120, '4h': 240 },
    startDistance: 24,
    coins: HEAVILY_TRADED_COINS,
    getSmallBarsOfPeriods: async (coin) => [await getBarsOfMonths(coin, '1m', getMonths(2024, 11, 24))],
  },
  {
    smallBarsPerBarOfTimeframes: { '6h': 72, '8h': 96, '12h': 144, '1d': 288 },
    startDistance: 24,
    coins: OLD_COINS,
    getSmallBarsOfPeriods: async (coin) => [await getBarsOfMonths(coin, '5m', getMonths(2024, 11, 24))],
  },
  {
    smallBarsPerBarOfTimeframes: { '3d': 72, '1w': 168, '1M': 720 },
    startDistance: 24,
    coins: OLD_COINS,
    getSmallBarsOfPeriods: async (coin) => [await getBarsOfMonths(coin, '1h', getMonths(2021, 0, 71))],
  },
];

async function getBarsOfMonths(coin, timeframe, months) {
  const barsPerMonth = await Promise.all(months.map((month) => getBars(`${coin}USDT`, timeframe, month)));
  return barsPerMonth.flat();
}

function getTradeDates(coin) {
  const DATE_COUNT = 720;
  const dates = Array.from({ length: DATE_COUNT }, (_value, i) => new Date(Date.UTC(2024, 11, 1 + i)).toISOString().slice(0, 10));
  return dates.filter((_date, i) => HEAVILY_TRADED_COINS[i % HEAVILY_TRADED_COINS.length] === coin);
}

function getMonths(year, firstMonthIndex, count) {
  return Array.from({ length: count }, (_value, i) => new Date(Date.UTC(year, firstMonthIndex + i)).toISOString().slice(0, 7));
}
