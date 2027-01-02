import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Exchange, Timeframe } from '@shared';
import { getOpenTimes, getRows } from '../bar-helpers';
import FakeDatabase from './fake-database';

const MONTH_OPEN_TIMES: number[] = [
  Date.UTC(2025, 10, 1),
  Date.UTC(2025, 11, 1),
  Date.UTC(2026, 0, 1),
  Date.UTC(2026, 1, 1),
  Date.UTC(2026, 2, 1),
];

const FUNDING_ENTRIES = Array.from({ length: 1500 }, (_, i) => ({ fundingTime: i * 8 * 60 * 60_000, fundingRate: '0.0001' }));

let klineOpenTimes: number[] = MONTH_OPEN_TIMES;

let isBarsUnavailable = false;
let barRequestDurationMs = 0;
let arrangeResponse = (openTimes: number[]): number[] => openTimes;
let database: FakeDatabase;

const EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2400 }] };

const get = jest.fn(async (url: string, config?: any): Promise<any> => {
  if (url.endsWith('.zip')) return { status: 404 };
  if (url.includes('/exchangeInfo')) return { data: EXCHANGE_INFO, headers: {} };

  if (url.includes('/fundingRate')) {
    const { startTime, endTime, limit } = config.params;
    const entries = FUNDING_ENTRIES.filter((entry) => entry.fundingTime >= startTime && entry.fundingTime <= endTime);
    return { data: entries.slice(0, limit), headers: {} };
  }

  if (isBarsUnavailable) throw new Error('bar download failed');
  const startTime = Number(config.params.startTime ?? 0);
  const endTime: number = Math.min(Number(config.params.endTime ?? Infinity), Date.now());
  const openedBars: number[] = klineOpenTimes.filter((openTime: number) => openTime >= startTime && openTime <= endTime);
  const limit = Number(config.params.limit);
  const responseOpenTimes: number[] = config.params.startTime === undefined ? openedBars.slice(-limit) : openedBars.slice(0, limit);
  if (barRequestDurationMs) jest.setSystemTime(Date.now() + barRequestDurationMs);

  return {
    data: arrangeResponse(responseOpenTimes).map((openTime: number) => [openTime, '1', '1', '1', '1', '0', 0, '0', 0]),
    headers: {},
  };
});

function countBarRequests(): number {
  return get.mock.calls.filter(([url]) => url.endsWith('/klines')).length;
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../../src/data/database');
});

describe('binance bars', () => {
  const BTCUSDT = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
  let binance: any;
  let barHistory: any;

  beforeEach(() => {
    klineOpenTimes = MONTH_OPEN_TIMES;
    isBarsUnavailable = false;
    barRequestDurationMs = 0;
    arrangeResponse = (openTimes) => openTimes;
    database = new FakeDatabase();
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../../src/data/database', () => ({ __esModule: true, default: database }));

    jest.isolateModules(() => {
      binance = require('../../src/exchanges/binance').default;
      barHistory = require('../../src/exchanges/bar-history').default;
    });
  });

  it('reads the prices, volume and trade count of a bar', async () => {
    const OPEN_TIME = Date.UTC(2026, 0, 1);
    const kline = [OPEN_TIME, '1', '4', '0.5', '2', '100', 0, '0', 7];
    jest.useFakeTimers({ now: OPEN_TIME + 60 * 60_000 });
    get.mockResolvedValueOnce({ data: EXCHANGE_INFO, headers: {} }).mockResolvedValueOnce({ data: [kline], headers: {} });
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', OPEN_TIME, Timeframe._1Hour);

    expect(getRows(bars)).toEqual([
      { openTime: OPEN_TIME, prices: { open: 1, high: 4, low: 0.5, close: 2 }, volume: 100, tradeCount: 7, fundingRate: 0 },
    ]);
  });

  it('leaves out a 31-day month until it has completed', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 31, 12) });
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', MONTH_OPEN_TIMES[0], Timeframe._1Month);

    expect(getOpenTimes(bars)).toEqual([Date.UTC(2025, 10, 1), Date.UTC(2025, 11, 1)]);
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    barRequestDurationMs = 1000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) - 500 });
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);

    expect(getOpenTimes(bars)).toEqual([klineOpenTimes[0]]);
  });

  it('stores a bar and returns it to backtests only once it closed 30 s before the download, but returns it to live trading before', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) + 29_000 });
    const backtestBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    const liveBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000, true);

    expect(getOpenTimes(backtestBars)).toEqual([klineOpenTimes[0]]);
    expect(getOpenTimes(liveBars)).toEqual(klineOpenTimes);
    expect(database.writtenOpenTimes).toEqual([klineOpenTimes[0]]);
  });

  it.each([true, false])('keeps every new bar when the download repeats the last stored bar = %s', async (hasOverlap) => {
    const openTimes: number[] = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10, 30) });
    klineOpenTimes = openTimes.slice(0, 1);
    database.storeCompleteHistory(getRows(await binance.getBarsFromStartUntilNow('BTCUSDT', openTimes[0], Timeframe._1Hour)));
    klineOpenTimes = hasOverlap ? openTimes : openTimes.slice(1);
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);

    expect(getOpenTimes(bars)).toEqual(openTimes);
    expect(database.writtenOpenTimes).toEqual(openTimes.slice(1));
  });

  it('returns only the newest bars, but stores every downloaded bar', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10, 30) });
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 2);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes.slice(1));
    expect(database.writtenOpenTimes).toEqual(klineOpenTimes);
  });

  it('reuses stored minute bars when another backtest starts a few minutes after the first download', async () => {
    const firstDownload: number = Date.UTC(2026, 2, 1, 10, 0, 30);
    klineOpenTimes = [Date.UTC(2026, 2, 1, 9, 59), Date.UTC(2026, 2, 1, 10)];
    jest.useFakeTimers({ now: firstDownload });
    const firstBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Minute, 1000);
    const barRequestCount: number = countBarRequests();

    jest.setSystemTime(firstDownload + 5 * 60_000);
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Minute, 1000);

    expect(getOpenTimes(firstBars)).toEqual([klineOpenTimes[0]]);
    expect(getRows(bars)).toEqual(getRows(firstBars));
    expect(countBarRequests()).toBe(barRequestCount);
  });

  it('downloads a bar once it closed 30 s ago', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10) + 29_000 });
    const downloadedBars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);
    database.storeCompleteHistory(getRows(downloadedBars).slice(0, 2));
    const barsBeforeFinal: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 10) + 30_000);
    const barsOnceFinal: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);

    expect([getOpenTimes(barsBeforeFinal).at(-1), getOpenTimes(barsOnceFinal).at(-1)]).toEqual([klineOpenTimes[1], klineOpenTimes[2]]);
  });

  it('does not download again before a bar the last download could not see has become final, even when no bar traded since', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10) + 30_000 });
    database.storeCompleteHistory(getRows(await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour)));
    await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 11));
    await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);

    expect(countBarRequests()).toBe(2);
  });

  it('returns only the newest stored bars when they are up to date', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10, 5) });
    database.storeCompleteHistory(getRows(await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour)));
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 2);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes.slice(1));
    expect(database.writtenOpenTimes).toEqual([]);
  });

  it('reads every funding payment of a time range that has more of them than fit in one request', async () => {
    const lastEntry = FUNDING_ENTRIES.at(-1)!;
    const fundingPayments: any[] = await binance.fetchFundingPayments('BTCUSDT', { startTime: 0, endTime: lastEntry.fundingTime });

    expect(fundingPayments).toEqual(FUNDING_ENTRIES.slice(0, -1).map(({ fundingTime }) => ({ time: fundingTime, rate: 0.0001 })));
  });

  it('fails when the bars cannot be downloaded', async () => {
    isBarsUnavailable = true;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });

    await expect(binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month)).rejects.toThrow(
      'bar download failed',
    );
  });

  it('fetches a missing February as soon as it has ended', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 0, 0, 5) });
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 1, 1), Timeframe._1Month);

    expect(getOpenTimes(bars)).toEqual([Date.UTC(2026, 1, 1)]);
  });

  it('requests as many bars as fit in one request for every part of the time range', async () => {
    klineOpenTimes = Array.from({ length: 2500 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60_000);
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) + 2500 * 60_000 });
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Minute);
    const barRequestConfigs: any[] = get.mock.calls.filter(([url]) => url.endsWith('/klines')).map(([, config]) => config);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes);
    expect(barRequestConfigs.map((config) => [config.params.startTime, config.params.endTime])).toEqual([
      [klineOpenTimes[0], undefined],
      [klineOpenTimes[0], klineOpenTimes[1000] - 1],
      [klineOpenTimes[1000], klineOpenTimes[2000] - 1],
      [klineOpenTimes[2000], Date.now() - 1],
    ]);
  });

  it.each([
    { arrangement: 'in reverse', arrange: (openTimes: number[]) => [...openTimes].reverse() },
    { arrangement: 'with its last bar repeated', arrange: (openTimes: number[]) => [...openTimes, ...openTimes.slice(-1)] },
  ])('keeps every completed bar once and in order when a response arrives $arrangement', async ({ arrange }) => {
    klineOpenTimes = Array.from({ length: 2501 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60_000);
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) + 2500 * 60_000 });
    arrangeResponse = arrange;

    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Minute);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes.slice(0, 2500));
  });
});

describe('binance pairs', () => {
  it('lists only perpetual futures that are trading and quoted in a dollar stablecoin', async () => {
    const FUTURES = [
      { symbol: 'ETHUSDT', contractType: 'PERPETUAL', status: 'TRADING', quoteAsset: 'USDT' },
      { symbol: 'BTCUSDC', contractType: 'PERPETUAL', status: 'TRADING', quoteAsset: 'USDC' },
      { symbol: 'BTCUSDT_261225', contractType: 'CURRENT_QUARTER', status: 'TRADING', quoteAsset: 'USDT' },
      { symbol: 'LUNAUSDT', contractType: 'PERPETUAL', status: 'SETTLING', quoteAsset: 'USDT' },
      { symbol: 'ETHBTC', contractType: 'PERPETUAL', status: 'TRADING', quoteAsset: 'BTC' },
      { symbol: 'JUPUSDT', contractType: 'PERPETUAL', status: 'TRADING', quoteAsset: 'USDT' },
    ];

    const exchangeInfoGet = jest.fn<(url: string) => Promise<{ data: unknown; headers: unknown }>>(async () => ({
      data: { ...EXCHANGE_INFO, symbols: FUTURES },
      headers: {},
    }));

    const updateBinanceSymbols = jest.fn<(symbols: string[]) => Promise<void>>(async () => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get: exchangeInfoGet } }));

    jest.doMock('../../src/data/database', () => ({
      __esModule: true,
      default: {
        readBinanceSymbolsIfUpToDate: async () => null,
        updateBinanceSymbols,
        readBinanceRateLimit: async () => null,
        updateBinanceRateLimit: async () => undefined,
      },
    }));

    let binance: any;

    jest.isolateModules(() => {
      binance = require('../../src/exchanges/binance').default;
    });

    const pairs: string[] = await binance.getPairs();

    expect(exchangeInfoGet).toHaveBeenCalledWith('https://fapi.binance.com/fapi/v1/exchangeInfo');
    expect(pairs).toEqual(['BTCUSDC', 'ETHUSDT', 'JUPUSDT']);
    expect(updateBinanceSymbols).toHaveBeenCalledWith(pairs);
  });
});
