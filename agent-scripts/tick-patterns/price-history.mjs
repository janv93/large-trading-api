import { inflateRawSync } from 'node:zlib';

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;

export async function getMinutesFromTrades(symbol, date) {
  const PRICE_COLUMN = 1;
  const TIME_COLUMN = 5;
  const trades = await fetchRows(`daily/aggTrades/${symbol}/${symbol}-aggTrades-${date}.zip`);
  const minutes = [];
  let lastMinute;
  let lastSecond;

  for (const trade of trades) {
    const price = trade[PRICE_COLUMN];
    const minute = Math.floor(trade[TIME_COLUMN] / MS_PER_MINUTE);
    const second = Math.floor(trade[TIME_COLUMN] / MS_PER_SECOND);
    if (minute !== lastMinute) minutes.push({ openTime: minute * MS_PER_MINUTE, open: price, livePrices: [] });
    const { livePrices } = minutes.at(-1);
    if (second === lastSecond) livePrices.pop();
    livePrices.push(price);
    lastMinute = minute;
    lastSecond = second;
  }

  return minutes;
}

export async function getBars(symbol, timeframe, month) {
  const bars = await fetchRows(`monthly/klines/${symbol}/${timeframe}/${symbol}-${timeframe}-${month}.zip`);
  return bars.map(([openTime, open, high, low, close]) => ({ openTime, open, livePrices: getLivePrices({ open, high, low, close }) }));
}

function getLivePrices({ open, high, low, close }) {
  const turningPoints = close >= open ? [open, low, high, close] : [open, high, low, close];
  return turningPoints.slice(1).flatMap((price, i) => getPricesTowards(turningPoints[i], price));
}

function getPricesTowards(startPrice, endPrice) {
  const STEP_COUNT = 5;
  const shares = Array.from({ length: STEP_COUNT }, (_value, i) => (i + 1) / STEP_COUNT);
  return shares.map((share) => startPrice * (1 - share) + endPrice * share);
}

async function fetchRows(filePath) {
  const url = `https://data.binance.vision/data/futures/um/${filePath}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} responded with ${response.status}`);
  const rows = unzip(Buffer.from(await response.arrayBuffer())).split('\n');
  return rows.map((row) => row.split(',').map(Number)).filter(([firstNumber]) => firstNumber > 0);
}

function unzip(zipFile) {
  const HEADER_LENGTH = 30;
  const fileNameLength = zipFile.readUInt16LE(26);
  const extraFieldLength = zipFile.readUInt16LE(28);
  return inflateRawSync(zipFile.subarray(HEADER_LENGTH + fileNameLength + extraFieldLength)).toString();
}
