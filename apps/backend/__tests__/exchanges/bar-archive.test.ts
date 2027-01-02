import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { timeframeToMilliseconds } from '@utils';
import { getOpenTimes, getRows } from '../bar-helpers';
import { createZipFile } from './archive-helpers';
import FakeDatabase from './fake-database';

const SOLUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'SOLUSDT' };
const XBTUSDTM: ExchangeSymbol = { exchange: Exchange.Kucoin, symbol: 'XBTUSDTM' };
const FIRST_OPEN_TIME: number = Date.UTC(2021, 0, 1);
const MS_PER_DAY = 24 * 60 * 60_000;
const ARCHIVE_PRICE = 2;
const API_PRICE = 1;
const EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2400 }] };

describe('bar archive', () => {
  let archivedRows: Map<string, string[]>;
  let isArchiveUnavailable: boolean;
  let database: FakeDatabase;
  let barHistory: any;

  const get = jest.fn(async (url: string, config?: any): Promise<any> => {
    if (url.endsWith('.zip')) return getArchiveResponse(url);
    if (url.includes('/exchangeInfo')) return { data: EXCHANGE_INFO, headers: {} };
    if (url.includes('/fundingRate')) return { data: [], headers: {} };
    if (url.includes('/funding-rates')) return { data: { code: '200000', data: [] }, headers: {} };

    if (url.includes('/contracts/')) return { data: { code: '200000', data: { symbol: 'XBTUSDTM' } }, headers: {} };

    if (url.includes('kucoin')) {
      const { granularity, from, to } = config.params;
      return { data: { code: '200000', data: createApiKlines(granularity * 60_000, from, to, 200) }, headers: {} };
    }

    const { interval, startTime, endTime, limit } = config.params;
    return { data: createApiKlines(timeframeToMilliseconds(interval), startTime, endTime, limit), headers: {} };
  });

  function getArchiveResponse(url: string): any {
    if (isArchiveUnavailable) throw new Error('archive unavailable');
    const rows: string[] | undefined = archivedRows.get(url.split('/').at(-1)!);
    return rows ? { status: 200, data: createZipFile(['time,open,high,low,close,volume', ...rows, ''].join('\n')) } : { status: 404 };
  }

  function createApiKlines(intervalMs: number, startTime: number | undefined, endTime = Infinity, limit: number): unknown[] {
    const minOpenTime: number = Math.max(startTime ?? endTime - limit * intervalMs, FIRST_OPEN_TIME);
    const firstOpenTime: number = Math.ceil(minOpenTime / intervalMs) * intervalMs;
    const lastOpenTime: number = Math.min(endTime, Date.now());
    const klineCount: number = Math.min(Math.floor((lastOpenTime - firstOpenTime) / intervalMs) + 1, limit);
    return Array.from({ length: Math.max(klineCount, 0) }, (_, i) => [firstOpenTime + i * intervalMs, 1, 1, 1, 1, 10, 0, 0, 5]);
  }

  function createRows(startTime: number, endTime: number, intervalMs: number): string[] {
    return Array.from({ length: (endTime - startTime) / intervalMs }, (_, i) => `${startTime + i * intervalMs},2,2,2,2,10,0,0,5`);
  }

  function archiveMonth(month: string, timeframe: Timeframe = Timeframe._5Minutes): void {
    const startTime: number = Date.parse(`${month}-01`);
    const endTime: number = new Date(startTime).setUTCMonth(new Date(startTime).getUTCMonth() + 1);
    archivedRows.set(`SOLUSDT-${timeframe}-${month}.zip`, createRows(startTime, endTime, timeframeToMilliseconds(timeframe)));
  }

  function archiveDays(firstDay: string, lastDay: string, symbol = 'SOLUSDT'): void {
    for (let startTime = Date.parse(firstDay); startTime <= Date.parse(lastDay); startTime += MS_PER_DAY) {
      archivedRows.set(`${symbol}-5m-${getDay(startTime)}.zip`, createRows(startTime, startTime + MS_PER_DAY, 5 * 60_000));
    }
  }

  function getDay(time: number): string {
    return new Date(time).toISOString().split('T')[0];
  }

  function getRequestedFiles(): string[] {
    return get.mock.calls.filter(([url]) => url.includes('/klines/')).map(([url]) => url.split('/').at(-1)!);
  }

  function getDaysWithPrice(bars: Bars, price: number): string[] {
    const rows: any[] = getRows(bars).filter((row) => row.prices.close === price);
    return [...new Set(rows.map((row) => getDay(row.openTime)))];
  }

  function expectNoMissingBar(bars: Bars, barCount: number): void {
    const openTimes: number[] = getOpenTimes(bars);
    const intervalMs: number = timeframeToMilliseconds(bars.timeframe);

    expect(openTimes).toEqual(Array.from({ length: barCount }, (_, i) => openTimes.at(-1)! - (barCount - 1 - i) * intervalMs));
  }

  beforeEach(() => {
    archivedRows = new Map();
    isArchiveUnavailable = false;
    database = new FakeDatabase();
    get.mockClear();
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12, 1) });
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

  it('takes whole months first, then single days, and only the rest from the exchange', async () => {
    const BAR_COUNT = 25_000;
    archiveMonth('2025-12');
    archiveMonth('2026-01');
    archiveDays('2026-02-01', '2026-02-09');
    archiveDays('2026-02-11', '2026-03-02');
    const bars: Bars = await barHistory.getBars(SOLUSDT, Timeframe._5Minutes, BAR_COUNT);

    expectNoMissingBar(bars, BAR_COUNT);
    expect(getDaysWithPrice(bars, API_PRICE)).toEqual(['2026-02-10', '2026-02-28', '2026-03-01', '2026-03-02', '2026-03-03']);
    expect(getRequestedFiles().filter((file) => file.length === 'SOLUSDT-5m-2026-01.zip'.length)).toHaveLength(3);
    expect(getRequestedFiles().filter((file) => file.includes('2026-01'))).toEqual(['SOLUSDT-5m-2026-01.zip']);
  });

  it('asks the exchange for a range that fits into one request', async () => {
    archiveMonth('2026-02');
    const bars: Bars = await barHistory.getBars(SOLUSDT, Timeframe._5Minutes, 2000);

    expectNoMissingBar(bars, 2000);
    expect(getRequestedFiles()).toEqual([]);
  });

  it('does not use days that miss bars, neither from a month nor from a day', async () => {
    const MISSING_OPEN_TIMES: number[] = [Date.UTC(2026, 0, 10, 3), Date.UTC(2026, 0, 20, 3)];
    archiveMonth('2026-01');
    archiveMonth('2026-02');
    archiveDays('2026-01-10', '2026-01-10');
    archiveDays('2026-01-20', '2026-01-20');

    for (const file of ['SOLUSDT-5m-2026-01.zip', 'SOLUSDT-5m-2026-01-20.zip']) {
      const rows: string[] = archivedRows.get(file)!;
      archivedRows.set(
        file,
        rows.filter((row) => !MISSING_OPEN_TIMES.includes(Number(row.split(',')[0]))),
      );
    }

    const bars: Bars = await barHistory.getBars(SOLUSDT, Timeframe._5Minutes, 15_000);

    expectNoMissingBar(bars, 15_000);
    expect(getDaysWithPrice(bars, API_PRICE).filter((day) => day < '2026-02')).toEqual(['2026-01-20']);
    expect(getRequestedFiles().filter((file) => file.includes('2026-01-'))).toEqual([
      'SOLUSDT-5m-2026-01-10.zip',
      'SOLUSDT-5m-2026-01-20.zip',
    ]);
  });

  it.each([
    { timeframe: Timeframe._1Hour, barCount: 5000, hasFiles: true },
    { timeframe: Timeframe._4Hours, barCount: 5000, hasFiles: false },
    { timeframe: Timeframe._1Day, barCount: 1500, hasFiles: false },
  ])('uses files of $timeframe bars only when they hold enough bars', async ({ timeframe, barCount, hasFiles }) => {
    const bars: Bars = await barHistory.getBars(SOLUSDT, timeframe, barCount);

    expectNoMissingBar(bars, barCount);
    expect(getRequestedFiles().length > 0).toBe(hasFiles);
    expect(getRequestedFiles().every((file) => /-\d{4}-\d{2}\.zip$/.test(file))).toBe(true);
  });

  it('reads the files of KuCoin, which are unsorted and miss minutes without trades', async () => {
    const FIRST_DAY_OF_DOUBLED_VOLUME: number = Date.UTC(2025, 8, 29);
    const QUIET_OPEN_TIME: number = Date.UTC(2025, 8, 25, 6);
    jest.setSystemTime(Date.UTC(2025, 9, 5, 12, 1));
    archiveDays('2025-09-10', '2025-10-04', 'BTCUSDTM');
    archivedRows.forEach((rows) => rows.reverse());
    archivedRows.get('BTCUSDTM-5m-2025-09-25.zip')!.splice(287 - 72, 1);
    const bars: Bars = await barHistory.getBars(XBTUSDTM, Timeframe._5Minutes, 5000);
    const openTimes: number[] = getOpenTimes(bars);
    const archivedBars: any[] = getRows(bars).filter((row) => row.prices.close === ARCHIVE_PRICE);

    expect(openTimes).toHaveLength(5000);
    expect(openTimes).toEqual([...new Set(openTimes)].sort((a, b) => a - b));
    expect(openTimes).not.toContain(QUIET_OPEN_TIME);
    expect(openTimes).toContain(QUIET_OPEN_TIME + 5 * 60_000);
    expect(new Set(archivedBars.filter((row) => row.openTime < FIRST_DAY_OF_DOUBLED_VOLUME).map((row) => row.volume))).toEqual(
      new Set([10]),
    );
    expect(new Set(archivedBars.filter((row) => row.openTime >= FIRST_DAY_OF_DOUBLED_VOLUME).map((row) => row.volume))).toEqual(
      new Set([5]),
    );
    expect(getDaysWithPrice(bars, API_PRICE).slice(-2)).toEqual(['2025-10-04', '2025-10-05']);
    expect(getDaysWithPrice(bars, ARCHIVE_PRICE)).toHaveLength(17);
  });

  it('stores nothing from a range when the archive fails', async () => {
    isArchiveUnavailable = true;

    await expect(barHistory.getBars(SOLUSDT, Timeframe._5Minutes, 25_000)).rejects.toThrow('archive unavailable');
    expect(database.writtenOpenTimes).toHaveLength(1000);
  });

  it('has no files for stocks', async () => {
    let barArchive: any;

    jest.isolateModules(() => {
      barArchive = require('../../src/exchanges/bar-archive').default;
    });

    const spy: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'SPY', feed: AlpacaFeed.Iex };

    expect(await barArchive.getDays(spy, Timeframe._5Minutes, { startTime: 0, endTime: Date.now() })).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});
