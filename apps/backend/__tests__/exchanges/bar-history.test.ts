import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { createBarRow, createBars, getOpenTimes } from '../bar-helpers';
import FakeDatabase from './fake-database';

const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
const MS_PER_BAR = 60_000;
const FIRST_OPEN_TIME: number = Date.UTC(2026, 0, 1);
const DOWNLOAD_TIME: number = FIRST_OPEN_TIME + 40_000 * MS_PER_BAR + 30_000;
const EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2400 }] };

describe('bar history', () => {
  let openTimes: number[];
  let publishedUntilTimes: number[];
  let database: FakeDatabase;
  let barHistory: any;
  let runningRequestCount: number;
  let highestRunningRequestCount: number;
  let failsRequest: (params: any) => boolean;

  const get = jest.fn(async (url: string, config?: any): Promise<any> => {
    if (url.includes('/exchangeInfo')) return { data: EXCHANGE_INFO, headers: {} };
    if (url.includes('/fundingRate')) return { data: [], headers: {} };
    const publishedUntilTime: number = publishedUntilTimes.shift() ?? Infinity;
    highestRunningRequestCount = Math.max(highestRunningRequestCount, ++runningRequestCount);
    await Promise.resolve();
    runningRequestCount--;
    const { startTime, endTime = Infinity, limit } = config.params;
    if (failsRequest(config.params)) throw new Error('download failed');
    const openedBars: number[] = openTimes.filter((openTime) => openTime <= Math.min(endTime, Date.now(), publishedUntilTime));
    const responseOpenTimes: number[] =
      startTime === undefined ? openedBars.slice(-limit) : openedBars.filter((openTime) => openTime >= startTime).slice(0, limit);
    const data: unknown[] = responseOpenTimes.map((openTime) => [openTime, '1', '1', '1', '1', '0', 0, '0', 0]);
    const headers = { 'x-mbx-used-weight-1m': '0', date: new Date(Date.now()).toUTCString() };
    return { data, headers };
  });

  function getRequestedBarCounts(): number[] {
    const requests: any[] = get.mock.calls.filter(([url]) => url.includes('/klines')).map(([, config]) => config.params);
    return requests
      .filter((params) => params.limit > 1)
      .map(({ startTime = 0, endTime, limit }) => Math.min(openTimes.filter((time) => time >= startTime && time <= endTime).length, limit));
  }

  function countRequestedBars(): number {
    return getRequestedBarCounts().reduce((sum, barCount) => sum + barCount, 0);
  }

  function countBarRequests(): number {
    return get.mock.calls.filter(([url]) => url.includes('/klines')).length;
  }

  function getBars(newestBarCount: number, isLive = false): Promise<Bars> {
    return barHistory.getBars(BTCUSDT, Timeframe._1Minute, newestBarCount, isLive);
  }

  beforeEach(() => {
    openTimes = Array.from({ length: 50_000 }, (_, i) => FIRST_OPEN_TIME + i * MS_PER_BAR);
    publishedUntilTimes = [];
    database = new FakeDatabase();
    runningRequestCount = 0;
    highestRunningRequestCount = 0;
    failsRequest = () => false;
    get.mockClear();
    jest.useFakeTimers({ now: DOWNLOAD_TIME });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../../src/data/database', () => ({ __esModule: true, default: database }));

    jest.isolateModules(() => {
      barHistory = require('../../src/exchanges/bar-history').default;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.dontMock('axios');
    jest.dontMock('../../src/data/database');
  });

  it('downloads no more bars than needed', async () => {
    const bars: Bars = await getBars(1000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(39_000, 40_000));
    expect(getRequestedBarCounts()).toEqual([1000]);
  });

  it('downloads only the older bars when more bars are needed than before', async () => {
    await getBars(1000);
    get.mockClear();
    const bars: Bars = await getBars(3000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(37_000, 40_000));
    expect(getRequestedBarCounts()).toEqual([1000, 1000]);
  });

  it('fills the gaps before, between and after the stored bars', async () => {
    for (const minutesBefore of [20_000, 12_500, 6000]) {
      jest.setSystemTime(DOWNLOAD_TIME - minutesBefore * MS_PER_BAR);
      await getBars(1000);
    }

    jest.setSystemTime(DOWNLOAD_TIME);
    get.mockClear();
    const bars: Bars = await getBars(30_000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(10_000, 40_000));
    expect(countRequestedBars()).toBe(27_000);
  });

  it('requests nothing when all bars are stored', async () => {
    await getBars(5000);
    get.mockClear();
    const bars: Bars = await getBars(3500);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(36_500, 40_000));
    expect(getRequestedBarCounts()).toEqual([]);
  });

  it('downloads a long history in parallel', async () => {
    await getBars(30_000);

    expect(highestRunningRequestCount).toBeGreaterThan(20);
  });

  it('returns the whole history of a symbol with fewer bars than needed and does not look for older bars again', async () => {
    const bars: Bars = await getBars(1_000_000);
    const requestedBarCount: number = countRequestedBars();
    get.mockClear();
    const repeatedBars: Bars = await getBars(1_000_000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(0, 40_000));
    expect(requestedBarCount).toBe(40_000);
    expect(getOpenTimes(repeatedBars)).toEqual(getOpenTimes(bars));
    expect(get.mock.calls.filter(([url]) => url.includes('/klines'))).toEqual([]);
  });

  it('goes further back until it has enough bars when the symbol did not trade all the time', async () => {
    openTimes = openTimes.filter((_, i) => i % 1440 < 390);
    const completedOpenTimes: number[] = openTimes.filter((openTime) => openTime < DOWNLOAD_TIME - MS_PER_BAR);
    const bars: Bars = await getBars(5000);

    expect(getOpenTimes(bars)).toEqual(completedOpenTimes.slice(-5000));
    expect(countRequestedBars()).toBeLessThan(10_000);
  });

  it('closes a gap without bars between stored bars with a few requests and does not request it again', async () => {
    openTimes = openTimes.filter((_, i) => i < 38_000 || i >= 39_500);
    const timeRanges: number[][] = [
      [0, 38_000],
      [39_500, 40_000],
    ];

    for (const [firstIndex, endIndex] of timeRanges) {
      const timeRange = { startTime: FIRST_OPEN_TIME + firstIndex * MS_PER_BAR, endTime: FIRST_OPEN_TIME + endIndex * MS_PER_BAR };
      const rows: any[] = openTimes
        .filter((time) => time >= timeRange.startTime && time < timeRange.endTime)
        .map((time) => createBarRow(time, 1));
      await database.writeBars(createBars(rows), timeRange);
    }

    const bars: Bars = await getBars(1000);
    const requestedBarCounts: number[] = getRequestedBarCounts();
    await getBars(1000);

    expect(getOpenTimes(bars)).toEqual(openTimes.filter((time) => time < DOWNLOAD_TIME - MS_PER_BAR).slice(-1000));
    expect(requestedBarCounts.length).toBeLessThan(4);
    expect(getRequestedBarCounts()).toHaveLength(requestedBarCounts.length);
  });

  it('needs only 1 bar request for a symbol that stopped trading long ago', async () => {
    openTimes = openTimes.slice(0, 5000);
    jest.setSystemTime(openTimes[4999] + 60 * MS_PER_BAR);
    await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME);
    await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME + 60 * MS_PER_BAR);
    get.mockClear();
    const bars: Bars = await getBars(1000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(4000));
    expect(get.mock.calls.filter(([url]) => url.includes('/klines'))).toHaveLength(1);
  });

  it('downloads the bars of a symbol that trades again after a long pause', async () => {
    openTimes = openTimes.filter((_, i) => i < 5000 || i >= 39_990);
    jest.setSystemTime(openTimes[4999] + 60 * MS_PER_BAR);
    await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME);
    get.mockClear();
    const bars: Bars = await getBars(1000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(4010, 5010));
    expect(get.mock.calls.filter(([url]) => url.includes('/klines')).length).toBeLessThan(5);
  });

  it.each([
    { name: 'some of the newest bars', lateBarCount: 5 },
    { name: 'all bars since the last download', lateBarCount: 20 },
  ])('downloads $name later when the exchange published them late', async ({ lateBarCount }) => {
    await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME + 20 * MS_PER_BAR);
    publishedUntilTimes = [openTimes[40_019 - lateBarCount]];
    const barsWhileLate: Bars = await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME + 40 * MS_PER_BAR);
    const bars: Bars = await getBars(1000);

    expect(barsWhileLate.openTimes.at(barsWhileLate.index)).toBe(openTimes[40_019 - lateBarCount]);
    expect(getOpenTimes(bars)).toEqual(openTimes.slice(39_040, 40_040));
  });

  it('gives live trading the bars that the exchange published only after the stored bars were downloaded', async () => {
    publishedUntilTimes = [openTimes[39_994]];

    expect(getOpenTimes(await getBars(900, true))).toEqual(openTimes.slice(39_100, 40_000));
  });

  it('returns the newest completed bar to live trading, but stores it only once it is final', async () => {
    jest.setSystemTime(DOWNLOAD_TIME - 20_000);
    const liveBars: Bars = await getBars(1000, true);

    expect(getOpenTimes(liveBars)).toEqual(openTimes.slice(39_000, 40_000));
    expect(database.writtenOpenTimes.at(-1)).toBe(openTimes[39_998]);
  });

  it('needs only a few requests for the first download of a symbol that stopped trading long ago', async () => {
    openTimes = openTimes.slice(0, 5000);
    const bars: Bars = await getBars(1500);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(3500));
    expect(countBarRequests()).toBeLessThan(5);
  });

  it('downloads only a few more bars than needed when a symbol stopped trading long ago', async () => {
    openTimes = openTimes.slice(0, 20_000);
    jest.setSystemTime(openTimes[19_999] + 60 * MS_PER_BAR);
    await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME);
    get.mockClear();
    const bars: Bars = await getBars(2000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(18_000));
    expect(countRequestedBars()).toBeLessThanOrEqual(2000);
  });

  it('downloads no more bars than needed when a symbol trades again after a long pause', async () => {
    openTimes = openTimes.filter((_, i) => i < 20_000 || i >= 39_990);
    await getBars(1000);
    get.mockClear();
    const bars: Bars = await getBars(2000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(18_010, 20_010));
    expect(getRequestedBarCounts()).toEqual([1000]);
  });

  it('jumps over a long pause that ends right before the newest downloaded bars', async () => {
    openTimes = openTimes.filter((_, i) => i < 14_000 || i >= 39_000);
    jest.setSystemTime(openTimes[13_999] + MS_PER_BAR + 30_000);
    await getBars(1000);
    jest.setSystemTime(DOWNLOAD_TIME);
    get.mockClear();
    const bars: Bars = await getBars(2000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(13_000, 15_000));
    expect(countRequestedBars()).toBe(2000);
    expect(countBarRequests()).toBeLessThan(5);
  });

  it('downloads no more bars than needed before a pause that started long before the newest downloaded bars', async () => {
    openTimes = openTimes.filter((_, i) => i < 14_000 || i >= 37_000);
    const bars: Bars = await getBars(6000);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(11_000, 17_000));
    expect(countRequestedBars()).toBe(6000);
  });

  it('uses a whole request when only 1 bar is missing', async () => {
    openTimes = openTimes.filter((_, i) => i < 38_500 || i >= 39_000);
    await getBars(1000);
    get.mockClear();
    const bars: Bars = await getBars(1001);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(38_499, 39_500));
    expect(getRequestedBarCounts()).toEqual([500]);
  });

  it('goes back twice as far every time when a symbol trades rarely', async () => {
    openTimes = openTimes.filter((_, i) => i % 10 === 0);
    const readBarBlockRanges = jest.spyOn(database, 'readBarBlockRanges');
    const bars: Bars = await getBars(3500);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(500, 4000));
    expect(readBarBlockRanges.mock.calls.length).toBeLessThan(10);
  });

  it('finds the newest bars before a pause in which some time was already downloaded', async () => {
    openTimes = openTimes.filter((_, i) => i < 5000);
    const EMPTY_TIME_RANGE = { startTime: FIRST_OPEN_TIME + 20_000 * MS_PER_BAR, endTime: FIRST_OPEN_TIME + 21_000 * MS_PER_BAR };
    await database.writeBars(createBars([createBarRow(openTimes[1000], 1)]), { startTime: openTimes[1000], endTime: openTimes[1000] + 1 });
    await database.writeBars(createBars([]), EMPTY_TIME_RANGE);
    const bars: Bars = await getBars(4500);

    expect(getOpenTimes(bars)).toEqual(openTimes.slice(500));
  });

  it('returns no bars for a symbol without bars', async () => {
    openTimes = [];
    const bars: Bars = await getBars(1000);

    expect(bars.lengthAtIndex).toBe(0);
    expect(countBarRequests()).toBe(1);
  });

  it('downloads the first bars of a symbol later when the exchange published them late', async () => {
    const lateOpenTimes: number[] = openTimes.slice(39_990);
    openTimes = [];
    await getBars(1000);
    openTimes = lateOpenTimes;
    jest.setSystemTime(DOWNLOAD_TIME + 5 * MS_PER_BAR);

    expect(getOpenTimes(await getBars(1000))).toEqual(lateOpenTimes.slice(0, 15));
  });

  it('stores nothing after a download failed, since the next run could already store the same bars', async () => {
    for (const minutesBefore of [20_000, 10_000]) {
      jest.setSystemTime(DOWNLOAD_TIME - minutesBefore * MS_PER_BAR);
      await getBars(1000);
    }

    jest.setSystemTime(DOWNLOAD_TIME);
    await getBars(1000);
    const writtenRangeCount: number = database.writtenRanges.length;
    failsRequest = ({ startTime }) => startTime < openTimes[20_000];

    await expect(getBars(25_000)).rejects.toThrow('download failed');
    await jest.advanceTimersByTimeAsync(1000);
    expect(database.writtenRanges).toHaveLength(writtenRangeCount);
  });

  it('returns the same bars as 1 single download whatever was stored before', async () => {
    const DOWNLOADS: number[][] = [
      [30_000, 700],
      [29_000, 2500],
      [15_000, 300],
      [14_980, 100],
      [9000, 6000],
      [3000, 1],
      [10, 1200],
    ];

    for (const [minutesBefore, newestBarCount] of DOWNLOADS) {
      jest.setSystemTime(DOWNLOAD_TIME - minutesBefore * MS_PER_BAR);
      const bars: Bars = await getBars(newestBarCount);
      const completedCount: number = 40_000 - minutesBefore;
      expect(getOpenTimes(bars)).toEqual(openTimes.slice(completedCount - newestBarCount, completedCount));
    }

    jest.setSystemTime(DOWNLOAD_TIME);
    expect(getOpenTimes(await getBars(35_000))).toEqual(openTimes.slice(5000, 40_000));
  });
});
