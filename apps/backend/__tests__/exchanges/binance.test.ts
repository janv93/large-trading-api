import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Exchange, Timeframe } from '@shared';
import { FundingPayment } from '@interfaces';
import { createBars, getOpenTimes, getRows } from '../bar-helpers';

const MONTH_OPEN_TIMES: number[] = [
  Date.UTC(2025, 10, 1),
  Date.UTC(2025, 11, 1),
  Date.UTC(2026, 0, 1),
  Date.UTC(2026, 1, 1),
  Date.UTC(2026, 2, 1),
];

let klineOpenTimes: number[] = MONTH_OPEN_TIMES;

const EIGHT_HOUR_FUNDING_ENTRIES = Array.from({ length: 91 * 3 }, (_, i) => ({
  fundingTime: Date.UTC(2025, 11, 1) + i * 8 * 60 * 60_000,
  fundingRate: '1',
}));

let fundingEntries = EIGHT_HOUR_FUNDING_ENTRIES;

let fundingPublishDelayMs = 0;
let isFundingUnavailable = false;
let isBarsUnavailable = false;
let barRequestDurationMs = 0;
let arrangePage = (openTimes: number[]): number[] => openTimes;
let storedBars: any[] = [];
let writtenOpenTimes: number[] = [];

const EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2400 }] };

const get = jest.fn(async (url: string, config?: any): Promise<{ data: unknown; headers: unknown }> => {
  if (url.includes('/exchangeInfo')) return { data: EXCHANGE_INFO, headers: {} };

  if (url.includes('/fundingRate')) {
    if (isFundingUnavailable) throw new Error('funding download failed');
    const { startTime, endTime } = config.params;
    const publishedEntries = fundingEntries.filter((entry) => entry.fundingTime + fundingPublishDelayMs <= Date.now());
    return { data: publishedEntries.filter((entry) => entry.fundingTime >= startTime && entry.fundingTime <= endTime), headers: {} };
  }

  if (isBarsUnavailable) throw new Error('bar download failed');
  const startTime = Number(config.params.startTime);
  const openedBars: number[] = klineOpenTimes.filter((openTime: number) => openTime >= startTime && openTime <= Date.now());
  const page: number[] = openedBars.slice(0, Number(config.params.limit));
  if (barRequestDurationMs) jest.setSystemTime(Date.now() + barRequestDurationMs);
  return { data: arrangePage(page).map((openTime: number) => [openTime, '1', '1', '1', '1', '0', 0, '0', 0]), headers: {} };
});

function getFundingRequestRanges(): number[][] {
  const fundingRequestConfigs: any[] = get.mock.calls.filter(([url]) => url.includes('/fundingRate')).map(([, config]) => config);
  return fundingRequestConfigs.map((config) => [config.params.startTime, config.params.endTime]);
}

function createFundingDatabase(): any {
  const storedPayments: FundingPayment[] = [];

  return {
    readFundingPayments: async (_exchange: Exchange, _symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> =>
      storedPayments.filter((payment: FundingPayment) => payment.time >= startTime && payment.time <= endTime),
    readLatestFundingPaymentTime: async (_exchange: Exchange, _symbol: string): Promise<number | undefined> => storedPayments.at(-1)?.time,
    writeFundingPayments: async (_exchange: Exchange, _symbol: string, payments: FundingPayment[]): Promise<void> => {
      storedPayments.push(...payments);
    },
    readBinanceRateLimit: async (): Promise<any> => null,
    updateBinanceRateLimit: async (_rateLimit: any): Promise<void> => undefined,
    readBars: async (symbol: string, timeframe: Timeframe, exchange: Exchange, newestBarCount: number): Promise<Bars> =>
      createBars(storedBars.slice(-newestBarCount), { exchange, symbol }, timeframe),
    writeBars: async (bars: Bars): Promise<void> => {
      writtenOpenTimes.push(...getOpenTimes(bars));
    },
    readLastBarFetchTime: async (): Promise<number | undefined> => undefined,
    updateLastBarFetchTime: async (): Promise<void> => undefined,
  };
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
    fundingEntries = EIGHT_HOUR_FUNDING_ENTRIES;
    fundingPublishDelayMs = 0;
    isFundingUnavailable = false;
    isBarsUnavailable = false;
    barRequestDurationMs = 0;
    arrangePage = (openTimes) => openTimes;
    storedBars = [];
    writtenOpenTimes = [];
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../../src/data/database', () => ({ __esModule: true, default: createFundingDatabase() }));

    jest.isolateModules(() => {
      binance = require('../../src/exchanges/binance').default;
      barHistory = require('../../src/exchanges/bar-history').default;
    });
  });

  it('reads the prices, volume and trade count of a bar', async () => {
    const OPEN_TIME = Date.UTC(2026, 0, 1);
    const kline = [OPEN_TIME, '1', '4', '0.5', '2', '100', 0, '0', 7];
    get.mockResolvedValueOnce({ data: EXCHANGE_INFO, headers: {} }).mockResolvedValueOnce({ data: [kline], headers: {} });
    const bars: Bars = await binance.fetchBarsFromStartUntilNow('BTCUSDT', OPEN_TIME, Timeframe._1Hour);

    expect(getRows(bars)).toEqual([
      { openTime: OPEN_TIME, prices: { open: 1, high: 4, low: 0.5, close: 2 }, volume: 100, tradeCount: 7, fundingRate: 0 },
    ]);
  });

  it('returns no bars and does not ask for funding payments when no bar has traded since the start', async () => {
    klineOpenTimes = [];
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Hour);

    expect(bars.lengthAtIndex).toBe(0);
    expect(getFundingRequestRanges()).toEqual([]);
  });

  it('leaves out a 31-day month until it has completed', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 31, 12) });
    const bars: Bars = await binance.fetchBarsFromStartUntilNow('BTCUSDT', MONTH_OPEN_TIMES[0], Timeframe._1Month);

    expect(getOpenTimes(bars)).toEqual([Date.UTC(2025, 10, 1), Date.UTC(2025, 11, 1)]);
  });

  it('assigns funding to a short month only until the month ends', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month);

    expect(getRows(bars).map((b: any) => [b.openTime, b.fundingRate])).toEqual([
      [Date.UTC(2026, 0, 1), 31 * 3],
      [Date.UTC(2026, 1, 1), 28 * 3],
    ]);
  });

  it('downloads the funding history of a symbol only once across timeframes', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });
    await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month);
    await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Day);

    expect(getFundingRequestRanges()).toEqual([
      [1, Date.UTC(2026, 2, 1) - 1],
      [Date.UTC(2026, 1, 28, 16) + 1, Date.UTC(2026, 2, 2) - 1],
    ]);
  });

  it('assigns older funding payments when a longer history is loaded later', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 1, 3) });
    await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month);
    jest.setSystemTime(Date.UTC(2026, 2, 3, 12));
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2025, 11, 1), Timeframe._1Month);

    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([31 * 3, 31 * 3, 28 * 3]);
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    barRequestDurationMs = 1000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) - 500 });
    const bars: Bars = await binance.fetchBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);

    expect(getOpenTimes(bars)).toEqual([klineOpenTimes[0]]);
  });

  it('stores a bar and returns it to backtests only once it closed 30 s before the download, but returns it to live trading before', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) + 29_000 });
    const backtestBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    const liveBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000, true);

    expect(getOpenTimes(backtestBars)).toEqual([klineOpenTimes[0]]);
    expect(getOpenTimes(liveBars)).toEqual(klineOpenTimes);
    expect(writtenOpenTimes).toEqual([klineOpenTimes[0], klineOpenTimes[0]]);
  });

  it.each([true, false])('keeps every new bar when the download repeats the last stored bar = %s', async (hasOverlap) => {
    const openTimes: number[] = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10, 30) });
    klineOpenTimes = openTimes.slice(0, 1);
    storedBars = getRows(await binance.fetchBarsFromStartUntilNow('BTCUSDT', openTimes[0], Timeframe._1Hour));
    klineOpenTimes = hasOverlap ? openTimes : openTimes.slice(1);
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);

    expect(getOpenTimes(bars)).toEqual(openTimes);
    expect(writtenOpenTimes).toEqual(openTimes.slice(1));
  });

  it('returns only the newest bars, but stores every downloaded bar', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10, 30) });
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 2);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes.slice(1));
    expect(writtenOpenTimes).toEqual(klineOpenTimes);
  });

  it('reuses stored minute bars when another backtest starts a few minutes after the first download', async () => {
    const firstDownload: number = Date.UTC(2026, 2, 1, 10, 0, 30);
    klineOpenTimes = [Date.UTC(2026, 2, 1, 9, 59), Date.UTC(2026, 2, 1, 10)];
    jest.useFakeTimers({ now: firstDownload });
    storedBars = getRows(await barHistory.getBars(BTCUSDT, Timeframe._1Minute, 1000));

    jest.setSystemTime(firstDownload + 5 * 60_000);
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Minute, 1000);

    expect(getRows(bars)).toEqual(storedBars);
    expect(get.mock.calls.filter(([url]) => url.includes('/klines'))).toHaveLength(1);
  });

  it('downloads a bar once it closed 30 s ago', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10) + 29_000 });
    storedBars = getRows(await binance.fetchBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour)).slice(0, 2);
    const barsBeforeFinal: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 10) + 30_000);
    const barsOnceFinal: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);

    expect([getOpenTimes(barsBeforeFinal).at(-1), getOpenTimes(barsOnceFinal).at(-1)]).toEqual([klineOpenTimes[1], klineOpenTimes[2]]);
  });

  it('does not download again before a bar the last download could not see has become final, even when no bar traded since', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10) + 30_000 });
    storedBars = getRows(await binance.fetchBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour));
    await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 11));
    await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 1000);
    const barRequestCount: number = get.mock.calls.filter(([url]) => url.includes('/klines')).length;

    expect(barRequestCount).toBe(2);
  });

  it('returns only the newest stored bars when they are up to date', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 10, 5) });
    storedBars = getRows(await binance.fetchBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour));
    const bars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Hour, 2);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes.slice(1));
    expect(writtenOpenTimes).toEqual([]);
  });

  it('does not ask for funding payments before the next one is due', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9, 30) });
    await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 9, 45));
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);

    expect(getFundingRequestRanges()).toHaveLength(1);
    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([0, 1]);
  });

  it('assigns a funding payment that the exchange published late', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    fundingPublishDelayMs = 2 * 60 * 60_000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9, 30) });
    await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 10, 30));
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', klineOpenTimes[0], Timeframe._1Hour);

    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([0, 1, 0]);
  });

  it('asks the exchange once per hour between payments', async () => {
    const BAR_OPEN_TIMES: number[] = [Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9), Date.UTC(2026, 2, 1, 9, 1)];
    const fundingRates: number[] = [];

    for (const barOpenTime of BAR_OPEN_TIMES) {
      jest.useFakeTimers({ now: barOpenTime + 60_000 });
      fundingRates.push(await binance.getFundingRate('BTCUSDT', barOpenTime, barOpenTime + 60_000 - 1));
    }

    expect(fundingRates).toEqual([1, 0, 0]);
    expect(getFundingRequestRanges()).toHaveLength(2);
  });

  it('returns a payment that comes before the next payment of the previous interval', async () => {
    fundingEntries = [...EIGHT_HOUR_FUNDING_ENTRIES, { fundingTime: Date.UTC(2026, 2, 1, 4), fundingRate: '1' }];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 0, 1) });
    await binance.getFundingRate('BTCUSDT', Date.UTC(2026, 2, 1, 0), Date.UTC(2026, 2, 1, 0, 1) - 1);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 4, 1));
    const paidRate: number = await binance.getFundingRate('BTCUSDT', Date.UTC(2026, 2, 1, 4), Date.UTC(2026, 2, 1, 4, 1) - 1);

    expect(paidRate).toBe(1);
  });

  it('assigns a funding payment made while no bar traded to the next bar, in history, in missing bars and live', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7, 58), Date.UTC(2026, 2, 1, 8, 2)];
    const FIRST_BAR_CLOSE_TIME: number = Date.UTC(2026, 2, 1, 7, 59);
    const SECOND_BAR_CLOSE_TIME: number = Date.UTC(2026, 2, 1, 8, 3);
    jest.useFakeTimers({ now: SECOND_BAR_CLOSE_TIME + 30_000 });
    const historicalBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Minute, 1000);
    const missingBars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', FIRST_BAR_CLOSE_TIME, Timeframe._1Minute);
    const liveRate: number = await binance.getFundingRate('BTCUSDT', FIRST_BAR_CLOSE_TIME, SECOND_BAR_CLOSE_TIME - 1);

    expect(historicalBars.fundingRates.slice(0, historicalBars.lengthAtIndex)).toEqual([0, 1]);
    expect(missingBars.fundingRates.slice(0, missingBars.lengthAtIndex)).toEqual([1]);
    expect(liveRate).toBe(1);
  });

  it('fails when the funding payments cannot be downloaded', async () => {
    isFundingUnavailable = true;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });

    await expect(binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month)).rejects.toThrow(
      'funding download failed',
    );
  });

  it('fails when the bars cannot be downloaded', async () => {
    isBarsUnavailable = true;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });

    await expect(binance.fetchBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month)).rejects.toThrow(
      'bar download failed',
    );
  });

  it('fetches a missing February as soon as it has ended', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 0, 0, 5) });
    const bars: Bars = await binance.fetchBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 1, 1), Timeframe._1Month);

    expect(getOpenTimes(bars)).toEqual([Date.UTC(2026, 1, 1)]);
  });

  it('fetches page after page until a page is not full', async () => {
    klineOpenTimes = Array.from({ length: 2500 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60_000);
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) + 2500 * 60_000 });
    const bars: Bars = await binance.fetchBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Minute);
    const barRequestConfigs: any[] = get.mock.calls.filter(([url]) => url.includes('/klines')).map(([, config]) => config);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes);
    expect(barRequestConfigs.map((config) => config.params.startTime)).toEqual([
      klineOpenTimes[0],
      klineOpenTimes[999] + 1,
      klineOpenTimes[1999] + 1,
    ]);
  });

  it.each([
    { arrangement: 'in reverse', arrange: (openTimes: number[]) => [...openTimes].reverse() },
    { arrangement: 'with its last bar repeated', arrange: (openTimes: number[]) => [...openTimes, ...openTimes.slice(-1)] },
  ])('keeps every completed bar once and in order when a page arrives $arrangement', async ({ arrange }) => {
    klineOpenTimes = Array.from({ length: 2501 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60_000);
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) + 2500 * 60_000 });
    arrangePage = arrange;

    const bars: Bars = await binance.fetchBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Minute);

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
