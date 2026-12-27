import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { clock } from '@utils';
import { createBarRow, createBars, getOpenTimes, getRows } from '../bar-helpers';

const AAPL: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Sip };

function loadAlpaca(get: jest.Mock<any>, database: any = {}): any {
  let alpaca: any;
  let barHistory: any;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
  jest.doMock('../../src/data/database', () => ({ __esModule: true, default: database }));

  jest.isolateModules(() => {
    alpaca = require('../../src/exchanges/alpaca').default;
    barHistory = require('../../src/exchanges/bar-history').default;
  });

  return { alpaca, barHistory };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../../src/data/database');
});

const FRIDAY_SESSION_CLOSE: number = Date.parse('2026-12-19T01:00:00Z');
const SATURDAY: number = Date.parse('2026-12-19T22:00:00Z');

function createBarReader(storedBars: any[]) {
  return async (symbol: string, timeframe: Timeframe, exchange: Exchange, _newestBarCount: number, feed: AlpacaFeed): Promise<Bars> =>
    createBars(storedBars, { exchange, symbol, feed }, timeframe);
}

describe('alpaca bars', () => {
  it('requires an explicit feed before reading any stock bars', async () => {
    const { barHistory } = loadAlpaca(jest.fn());
    const stock: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'AAPL' };
    await expect(barHistory.getBars(stock, Timeframe._1Hour, 1000)).rejects.toThrow('An Alpaca feed is required');
  });

  it('fails when the bars cannot be downloaded', async () => {
    const get = jest.fn(async () => {
      throw new Error('bar download failed');
    });

    const { alpaca } = loadAlpaca(get);

    await expect(alpaca.fetchBarsFromStartUntilNow('AAPL', clock.now() - 60_000, Timeframe._1Minute, AlpacaFeed.Sip)).rejects.toThrow(
      'bar download failed',
    );
  });

  it('reads the prices, volume and trade count of a bar', async () => {
    const OPEN_TIME = Date.UTC(2026, 0, 2, 15);
    const alpacaBar = { t: new Date(OPEN_TIME).toISOString(), o: 1, h: 4, l: 0.5, c: 2, v: 100, n: 7 };
    const { alpaca } = loadAlpaca(jest.fn(async () => ({ data: { bars: [alpacaBar], next_page_token: null }, headers: {} })));
    const bars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', OPEN_TIME, Timeframe._1Hour, AlpacaFeed.Sip);

    expect(bars.feed).toBe(AlpacaFeed.Sip);
    expect(getRows(bars)).toEqual([
      { openTime: OPEN_TIME, prices: { open: 1, high: 4, low: 0.5, close: 2 }, volume: 100, tradeCount: 7, fundingRate: 0 },
    ]);
  });

  it('returns no bars when no bar has traded since the start', async () => {
    const { alpaca } = loadAlpaca(jest.fn(async () => ({ data: { bars: null, next_page_token: null }, headers: {} })));
    const bars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', clock.now() - 60_000, Timeframe._1Minute, AlpacaFeed.Sip);

    expect(bars.lengthAtIndex).toBe(0);
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    const OPEN_TIMES: number[] = [Date.UTC(2026, 2, 2, 15), Date.UTC(2026, 2, 2, 16)];

    const get = jest.fn(async () => {
      const BARS = OPEN_TIMES.map((openTime: number) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
      jest.setSystemTime(clock.now() + 1000);
      return { data: { bars: BARS, next_page_token: null }, headers: {} };
    });

    const { alpaca } = loadAlpaca(get);
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 2, 17) - 500 });
    const bars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', OPEN_TIMES[0], Timeframe._1Hour, AlpacaFeed.Sip);

    expect(getOpenTimes(bars)).toEqual([OPEN_TIMES[0]]);
  });

  it.each([
    ['IEX', AlpacaFeed.Iex, 29_000],
    ['SIP', AlpacaFeed.Sip, 14 * 60_000 + 59_000],
  ])(
    'stores a bar of the %s feed and returns it to backtests only once it is final at the start of the download, but returns it to live trading before',
    async (_feedName, feed, timeSinceNewestClose) => {
      const OPEN_TIMES: number[] = [Date.UTC(2026, 2, 2, 15), Date.UTC(2026, 2, 2, 16)];
      const writtenOpenTimes: number[] = [];
      const writtenFeeds: (AlpacaFeed | undefined)[] = [];

      const get = jest.fn(async (url: string, config: any) => {
        if (url.endsWith('/corporate-actions')) return { data: { corporate_actions: {} }, headers: {} };
        expect(config.params.feed).toBe(feed);
        const BARS = OPEN_TIMES.map((openTime: number) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
        return { data: { bars: BARS, next_page_token: null }, headers: {} };
      });

      const database = {
        readBars: createBarReader([]),
        readHandledStockSplitIds: async () => [],
        readLastBarFetchTime: async () => undefined,
        updateLastBarFetchTime: async () => undefined,
        writeBars: async (bars: Bars) => {
          writtenOpenTimes.push(...getOpenTimes(bars));
          writtenFeeds.push(bars.feed);
        },
      };

      const { barHistory } = loadAlpaca(get, database);
      jest.useFakeTimers({ now: Date.UTC(2026, 2, 2, 17) + timeSinceNewestClose });
      const backtestBars: Bars = await barHistory.getBars({ ...AAPL, feed }, Timeframe._1Hour, 1000);
      const liveBars: Bars = await barHistory.getBars({ ...AAPL, feed }, Timeframe._1Hour, 1000, true);

      expect(getOpenTimes(backtestBars)).toEqual([OPEN_TIMES[0]]);
      expect(getOpenTimes(liveBars)).toEqual(OPEN_TIMES);
      expect(writtenOpenTimes).toEqual([OPEN_TIMES[0], OPEN_TIMES[0]]);
      expect(writtenFeeds).toEqual([feed, feed]);
    },
  );

  it('downloads up to 10000 bars per request', async () => {
    const OPEN_TIMES: number[] = Array.from({ length: 25_000 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60_000);

    const get = jest.fn(async (_url: string, config: any) => {
      const limit = Number(config.params.limit ?? 1000);
      if (limit > 10_000) throw new Error('invalid limit');
      const firstIndex = Number(config.params.page_token ?? 0);
      const page: number[] = OPEN_TIMES.slice(firstIndex, firstIndex + limit);
      const nextPageToken: string | null = firstIndex + limit < OPEN_TIMES.length ? String(firstIndex + limit) : null;
      const bars = page.map((openTime: number) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
      return { data: { bars, next_page_token: nextPageToken }, headers: {} };
    });

    const { alpaca } = loadAlpaca(get);
    const bars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', OPEN_TIMES[0], Timeframe._1Minute, AlpacaFeed.Sip);

    expect(getOpenTimes(bars)).toEqual(OPEN_TIMES);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('keeps every bar once and in order when a page repeats a bar or continues with older ones', async () => {
    const [FIRST, SECOND, THIRD, FOURTH]: number[] = [15, 16, 17, 18].map((hour) => Date.UTC(2026, 2, 2, hour));
    const PAGES: number[][] = [[FIRST, THIRD], [THIRD, FOURTH], [SECOND]];

    const get = jest.fn(async (_url: string, config: any) => {
      const pageIndex = Number(config.params.page_token ?? 0);
      const bars = PAGES[pageIndex].map((openTime) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
      return { data: { bars, next_page_token: pageIndex + 1 < PAGES.length ? String(pageIndex + 1) : null }, headers: {} };
    });

    const { alpaca } = loadAlpaca(get);
    const bars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', FIRST, Timeframe._1Hour, AlpacaFeed.Sip);

    expect(getOpenTimes(bars)).toEqual([FIRST, SECOND, THIRD, FOURTH]);
  });

  it.each([
    [Timeframe._1Month, '1Month', ['2025-12-01T05:00:00Z', '2026-01-01T05:00:00Z'], '2026-02-01T05:00:00Z'],
    [Timeframe._3Months, '3Month', ['2025-07-01T04:00:00Z', '2025-10-01T04:00:00Z'], '2026-01-01T05:00:00Z'],
    [Timeframe._6Months, '6Month', ['2025-01-01T05:00:00Z', '2025-07-01T04:00:00Z'], '2026-01-01T05:00:00Z'],
  ])(
    'downloads %s bars and leaves out the last one until it has completed in New York',
    async (timeframe, alpacaTimeframe, openTimes, closeTime) => {
      const get = jest.fn(async (_url: string, config: any) => {
        if (config.params.timeframe !== alpacaTimeframe) throw new Error('invalid timeframe');
        const bars = openTimes.map((t: string) => ({ t, o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
        return { data: { bars, next_page_token: null }, headers: {} };
      });

      const { alpaca } = loadAlpaca(get);
      const allOpenTimes: number[] = openTimes.map((openTime: string) => Date.parse(openTime));
      jest.useFakeTimers({ now: Date.parse(closeTime) - 1 });
      const unfinishedBars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', allOpenTimes[0], timeframe, AlpacaFeed.Sip);
      jest.setSystemTime(Date.parse(closeTime));
      const finishedBars: Bars = await alpaca.fetchBarsFromStartUntilNow('AAPL', allOpenTimes[0], timeframe, AlpacaFeed.Sip);

      expect(getOpenTimes(unfinishedBars)).toEqual(allOpenTimes.slice(0, -1));
      expect(getOpenTimes(finishedBars)).toEqual(allOpenTimes);
    },
  );
});

describe('alpaca stored bars', () => {
  const EARLY_CLOSE_SESSION_END: number = Date.parse('2026-12-24T22:00:00Z');
  const NASDAQ_CALENDAR = [
    { core_start: '2026-01-02T09:30:00-05:00', core_end: '2026-01-02T16:00:00-05:00' },
    { core_start: '2026-07-01T09:30:00-04:00', core_end: '2026-07-01T16:00:00-04:00' },
    { pre_start: '2026-11-13T04:00:00-05:00', post_end: '2026-11-13T20:00:00-05:00' },
    { overnight_start: '2026-12-16T21:00:00-05:00', post_end: '2026-12-17T20:00:00-05:00' },
    { overnight_start: '2026-12-17T21:00:00-05:00', pre_start: '2026-12-18T04:00:00-05:00', post_end: '2026-12-18T20:00:00-05:00' },
    { overnight_start: '2026-12-23T21:00:00-05:00', post_end: '2026-12-24T17:00:00-05:00' },
    { overnight_start: '2026-12-27T21:00:00-05:00', post_end: '2026-12-28T20:00:00-05:00' },
  ];
  const IEX_CALENDAR = [
    { pre_start: '2026-12-17T08:00:00-05:00', post_end: '2026-12-17T17:00:00-05:00' },
    { pre_start: '2026-12-18T08:00:00-05:00', post_end: '2026-12-18T17:00:00-05:00' },
    { pre_start: '2026-12-24T08:00:00-05:00', post_end: '2026-12-24T14:00:00-05:00' },
  ];

  function getCalendarResponse(url: string) {
    const calendar = url.endsWith('/IEX') ? IEX_CALENDAR : NASDAQ_CALENDAR;
    return { data: { calendar }, headers: {} };
  }

  async function createMarket(storedBar: any, lastBarFetchTime: number | undefined): Promise<any> {
    const get = jest.fn(async (url: string) => {
      if (url.includes('/calendar/')) return getCalendarResponse(url);
      if (url.endsWith('/corporate-actions')) return { data: { corporate_actions: {} }, headers: {} };
      return { data: { bars: [], next_page_token: null }, headers: {} };
    });

    const database = {
      readBars: createBarReader([storedBar]),
      readHandledStockSplitIds: async () => [],
      readLastBarFetchTime: async () => lastBarFetchTime,
      updateLastBarFetchTime: jest.fn(async () => undefined),
      writeBars: async () => undefined,
    };

    const { alpaca, barHistory } = loadAlpaca(get, database);
    await alpaca.init();
    get.mockClear();
    return { get, database, alpaca, barHistory };
  }

  function hasDownloadedBars(get: jest.Mock<any>): boolean {
    return get.mock.calls.some(([url]: any) => url.endsWith('/bars'));
  }

  it('does not download again while the market stays closed after the last stored bar', async () => {
    const { get, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 60_000, 1), undefined);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect(hasDownloadedBars(get)).toBe(false);
  });

  it.each([FRIDAY_SESSION_CLOSE + 15 * 60_000, undefined])(
    'reads the last download time (%s) only once across repeated backtests',
    async (lastBarFetchTime) => {
      const storedBar: any = createBarRow(FRIDAY_SESSION_CLOSE - 60_000, 1);
      const { database, barHistory, get } = await createMarket(storedBar, lastBarFetchTime);
      const readLastBarFetchTime = jest.spyOn(database, 'readLastBarFetchTime');
      jest.useFakeTimers({ now: SATURDAY });

      await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);
      await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

      expect(readLastBarFetchTime).toHaveBeenCalledTimes(1);
      expect(hasDownloadedBars(get)).toBe(false);
    },
  );

  it('checks trading hours once for all hourly bars that became available since the last download', async () => {
    const storedBar: any = createBarRow(Date.parse('2026-12-18T08:00:00-05:00'), 1);
    const lastBarFetchTime: number = Date.parse('2026-12-18T10:30:00-05:00');
    const { alpaca, barHistory } = await createMarket(storedBar, lastBarFetchTime);
    const wasMarketOpenDuring = jest.spyOn(alpaca, 'wasMarketOpenDuring');
    jest.useFakeTimers({ now: Date.parse('2026-12-18T15:30:00-05:00') });

    await barHistory.getBars(AAPL, Timeframe._1Hour, 1000);

    expect(wasMarketOpenDuring).toHaveBeenCalledTimes(1);
    expect(wasMarketOpenDuring).toHaveBeenCalledWith(
      Date.parse('2026-12-18T10:00:00-05:00'),
      Date.parse('2026-12-18T15:00:00-05:00'),
      AlpacaFeed.Sip,
    );
  });

  it('downloads when the session went on after the last stored bar and no download checked it since', async () => {
    const { get, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 2 * 3_600_000, 1), undefined);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect(hasDownloadedBars(get)).toBe(true);
  });

  it('does not download again once a download checked the end of the session', async () => {
    const lastBarFetchTime: number = FRIDAY_SESSION_CLOSE + 15 * 60_000;
    const { get, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 2 * 3_600_000, 1), lastBarFetchTime);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect(hasDownloadedBars(get)).toBe(false);
  });

  it('downloads again when the last download started less than 15 minutes after the session, since the free plan delays SIP data', async () => {
    const lastBarFetchTime: number = FRIDAY_SESSION_CLOSE + 14 * 60_000;
    const { get, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 2 * 3_600_000, 1), lastBarFetchTime);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect(hasDownloadedBars(get)).toBe(true);
  });

  it('downloads the Friday daily bar after the three-day wait if the previous download ran after trading but before midnight', async () => {
    const thursdayOpenTime: number = Date.parse('2026-11-12T05:00:00Z');
    const fridayAfterTrading: number = Date.parse('2026-11-13T20:30:00-05:00');
    const { get, barHistory } = await createMarket(createBarRow(thursdayOpenTime, 1), fridayAfterTrading);
    const nextDownloadTime: number = Date.parse('2026-11-16T20:30:00-05:00');

    jest.useFakeTimers({ now: nextDownloadTime - 1 });
    await barHistory.getBars(AAPL, Timeframe._1Day, 1000);
    expect(get).not.toHaveBeenCalled();

    jest.setSystemTime(nextDownloadTime);
    await barHistory.getBars(AAPL, Timeframe._1Day, 1000);
    expect(hasDownloadedBars(get)).toBe(true);
  });

  it('waits until a bar closed 15 minutes ago before downloading it, since the free plan delays SIP data', async () => {
    const storedBarOpenTime: number = Date.parse('2026-12-18T23:30:00Z');
    const lastBarFetchTime: number = Date.parse('2026-12-19T00:16:00Z');
    const { get, barHistory } = await createMarket(createBarRow(storedBarOpenTime, 1), lastBarFetchTime);
    jest.useFakeTimers({ now: Date.parse('2026-12-19T00:31:00Z') });
    await barHistory.getBars(AAPL, Timeframe._30Minutes, 1000);
    const hasDownloadedOneMinuteAfterClose: boolean = hasDownloadedBars(get);
    jest.setSystemTime(Date.parse('2026-12-19T00:45:00Z'));
    await barHistory.getBars(AAPL, Timeframe._30Minutes, 1000);

    expect([hasDownloadedOneMinuteAfterClose, hasDownloadedBars(get)]).toEqual([false, true]);
  });

  it.each([
    [Timeframe._1Month, '2026-10-01T04:00:00Z'],
    [Timeframe._3Months, '2026-04-01T04:00:00Z'],
    [Timeframe._6Months, '2025-07-01T04:00:00Z'],
  ])('downloads a completed %s bar when the market was open during it', async (timeframe, storedBarOpenTime) => {
    const { get, barHistory } = await createMarket(createBarRow(Date.parse(storedBarOpenTime), 1), undefined);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, timeframe, 1000);

    expect(hasDownloadedBars(get)).toBe(true);
  });

  it('downloads SIP bars of the overnight session once the first of them is final', async () => {
    const THURSDAY_SESSION_CLOSE: number = Date.parse('2026-12-18T01:00:00Z');
    const OVERNIGHT_SESSION_START: number = Date.parse('2026-12-18T02:00:00Z');
    const storedBar: any = createBarRow(THURSDAY_SESSION_CLOSE - 60_000, 1);
    const { get, barHistory } = await createMarket(storedBar, THURSDAY_SESSION_CLOSE + 15 * 60_000);
    jest.useFakeTimers({ now: OVERNIGHT_SESSION_START + 15 * 60_000 });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);
    const hasDownloadedBeforeFirstFinalBar: boolean = hasDownloadedBars(get);
    jest.setSystemTime(OVERNIGHT_SESSION_START + 16 * 60_000);
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect([hasDownloadedBeforeFirstFinalBar, hasDownloadedBars(get)]).toEqual([false, true]);
  });

  it('does not download on a holiday, but again once the overnight session on Sunday evening has a final bar', async () => {
    const SUNDAY_OVERNIGHT_SESSION_START: number = Date.parse('2026-12-28T02:00:00Z');
    const storedBar: any = createBarRow(EARLY_CLOSE_SESSION_END - 60_000, 1);
    const { get, barHistory } = await createMarket(storedBar, EARLY_CLOSE_SESSION_END + 15 * 60_000);
    jest.useFakeTimers({ now: Date.parse('2026-12-25T17:00:00Z') });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);
    const hasDownloadedOnHoliday: boolean = hasDownloadedBars(get);
    jest.setSystemTime(SUNDAY_OVERNIGHT_SESSION_START + 16 * 60_000);
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect([hasDownloadedOnHoliday, hasDownloadedBars(get)]).toEqual([false, true]);
  });

  it('does not download after the post-market session of an early close has ended', async () => {
    const storedBar: any = createBarRow(EARLY_CLOSE_SESSION_END - 60_000, 1);
    const { get, barHistory } = await createMarket(storedBar, EARLY_CLOSE_SESSION_END + 15 * 60_000);
    jest.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect(hasDownloadedBars(get)).toBe(false);
  });

  it.each([
    ['after its early close', '2026-12-24T19:00:00Z', '2026-12-24T21:30:00Z'],
    ['overnight', '2026-12-17T22:00:00Z', '2026-12-18T04:00:00Z'],
  ])('does not download IEX bars %s, since IEX trades shorter hours', async (_period, iexSessionEnd, now) => {
    const IEX_SESSION_END: number = Date.parse(iexSessionEnd);
    const storedBar: any = createBarRow(IEX_SESSION_END - 60_000, 1);
    const { get, barHistory } = await createMarket(storedBar, IEX_SESSION_END + 60_000);
    jest.useFakeTimers({ now: Date.parse(now) });
    await barHistory.getBars({ ...AAPL, feed: AlpacaFeed.Iex }, Timeframe._1Minute, 1000);

    expect(hasDownloadedBars(get)).toBe(false);
  });

  it.each([
    ['SIP', AlpacaFeed.Sip],
    ['IEX', AlpacaFeed.Iex],
  ])('waits 15 minutes between %s minute downloads even when the last trade was hours ago', async (_feedName, feed) => {
    const lastBarFetchTime: number = Date.parse('2026-12-18T17:00:00Z');
    const storedBar: any = createBarRow(Date.parse('2026-12-18T15:00:00Z'), 1);
    const { get, barHistory, database } = await createMarket(storedBar, lastBarFetchTime);
    const nextDownloadTime: number = lastBarFetchTime + 15 * 60_000;

    jest.useFakeTimers({ now: nextDownloadTime - 1 });
    const bars: Bars = await barHistory.getBars({ ...AAPL, feed }, Timeframe._1Minute, 1000);
    expect(getRows(bars)).toEqual([storedBar]);
    expect(get).not.toHaveBeenCalled();
    expect(database.updateLastBarFetchTime).not.toHaveBeenCalled();

    jest.setSystemTime(nextDownloadTime);
    await barHistory.getBars({ ...AAPL, feed }, Timeframe._1Minute, 1000);
    expect(hasDownloadedBars(get)).toBe(true);
  });

  it('always downloads for live trading even when a backtest just downloaded the same bars', async () => {
    const lastBarFetchTime: number = Date.parse('2026-12-18T15:00:00Z');
    const storedBar: any = createBarRow(lastBarFetchTime - 2 * 60_000, 1);
    const { get, barHistory } = await createMarket(storedBar, lastBarFetchTime);
    jest.useFakeTimers({ now: lastBarFetchTime + 60_000 });
    await barHistory.getBars({ ...AAPL, feed: AlpacaFeed.Iex }, Timeframe._1Minute, 1000, true);

    expect(hasDownloadedBars(get)).toBe(true);
  });

  it('records when a first download started, not when it ended', async () => {
    const { get, database, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 60_000, 1), undefined);
    database.readBars = createBarReader([]);
    jest.useFakeTimers({ now: SATURDAY });

    get.mockImplementation(async (url: string) => {
      if (url.endsWith('/corporate-actions')) return { data: { corporate_actions: {} }, headers: {} };
      jest.setSystemTime(SATURDAY + 60_000);
      return { data: { bars: [], next_page_token: null }, headers: {} };
    });

    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect(database.updateLastBarFetchTime).toHaveBeenCalledWith('AAPL', Timeframe._1Minute, Exchange.Alpaca, SATURDAY, AlpacaFeed.Sip);
  });

  it('does not record a download whose bars could not be stored', async () => {
    const { database, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 60_000, 1), undefined);
    database.readBars = createBarReader([]);
    database.writeBars = async () => Promise.reject(new Error('write failed'));
    jest.useFakeTimers({ now: SATURDAY });

    await expect(barHistory.getBars(AAPL, Timeframe._1Minute, 1000)).rejects.toThrow('write failed');
    expect(database.updateLastBarFetchTime).not.toHaveBeenCalled();
  });

  it('downloads a 30-minute bar that completed after the last download, even when that download was less than 30 minutes ago', async () => {
    const FRIDAY_SESSION_OPEN: number = Date.parse('2026-12-18T09:00:00Z');
    const storedBars: any[] = [];
    let lastBarFetchTime: number | undefined;

    const get = jest.fn(async (url: string, config: any) => {
      if (url.includes('/calendar/')) return getCalendarResponse(url);
      if (url.endsWith('/corporate-actions')) return { data: { corporate_actions: {} }, headers: {} };
      const newestOpenTime: number = Math.min(clock.now() - 15 * 60_000, FRIDAY_SESSION_CLOSE - 1);
      const bars: unknown[] = [];

      for (
        let openTime = Math.max(Date.parse(config.params.start), FRIDAY_SESSION_OPEN);
        openTime <= newestOpenTime;
        openTime += 30 * 60_000
      ) {
        bars.push({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 1, n: 1 });
      }

      return { data: { bars, next_page_token: null }, headers: {} };
    });

    const database = {
      readBars: createBarReader(storedBars),
      writeBars: async (bars: Bars) => {
        storedBars.push(...getRows(bars));
      },
      readHandledStockSplitIds: async () => [],
      readLastBarFetchTime: async () => lastBarFetchTime,
      updateLastBarFetchTime: async (_symbol: string, _timeframe: Timeframe, _exchange: Exchange, fetchTime: number) => {
        lastBarFetchTime = fetchTime;
      },
    };

    const { alpaca, barHistory } = loadAlpaca(get, database);
    await alpaca.init();
    jest.useFakeTimers({ now: Date.parse('2026-12-19T00:29:00Z') });
    await barHistory.getBars(AAPL, Timeframe._30Minutes, 1000);
    jest.setSystemTime(Date.parse('2026-12-19T00:46:00Z'));
    const bars: Bars = await barHistory.getBars(AAPL, Timeframe._30Minutes, 1000);

    expect(getOpenTimes(bars).at(-1)).toBe(Date.parse('2026-12-19T00:00:00Z'));
  });

  it.each([
    { reason: 'empty', calendar: [] },
    { reason: 'malformed', calendar: [{ core_start: 'invalid' }] },
  ])('fails initialization when a calendar is $reason', async ({ calendar }) => {
    const get = jest.fn(async () => ({ data: { calendar }, headers: {} }));
    const { alpaca } = loadAlpaca(get);

    await expect(alpaca.init()).rejects.toThrow('Invalid Alpaca calendar for NASDAQ');
  });

  it('identifies the market when the second calendar request fails', async () => {
    const get = jest.fn(async (url: string) => {
      if (url.endsWith('/IEX')) throw new Error('network error');
      return getCalendarResponse(url);
    });

    const { alpaca } = loadAlpaca(get);
    await expect(alpaca.init()).rejects.toThrow('Failed to fetch the IEX calendar: network error');
  });

  it('loads both calendars once at startup and checks live and historical sessions synchronously', async () => {
    const get = jest.fn(async (url: string, _config: unknown) => getCalendarResponse(url));
    const { alpaca } = loadAlpaca(get);
    await alpaca.init();

    const overnight: number = Date.parse('2026-12-17T22:00:00-05:00');
    jest.useFakeTimers({ now: overnight });
    expect(alpaca.isInSession(AlpacaFeed.Sip)).toBe(true);
    expect(alpaca.isInSession(AlpacaFeed.Iex)).toBe(false);
    expect(alpaca.wasMarketOpenDuring(overnight, overnight + 60_000, AlpacaFeed.Sip)).toBe(true);
    expect(alpaca.wasMarketOpenDuring(overnight, overnight + 60_000, AlpacaFeed.Iex)).toBe(false);

    jest.setSystemTime(Date.parse('2026-12-24T08:00:00-05:00'));
    expect(alpaca.isInSession(AlpacaFeed.Iex)).toBe(true);
    jest.setSystemTime(Date.parse('2026-12-24T14:00:00-05:00'));
    expect(alpaca.isInSession(AlpacaFeed.Iex)).toBe(false);

    expect(get).toHaveBeenCalledTimes(2);
    const options = expect.objectContaining({ params: { start: '2001-01-01', end: '2100-12-31' } });
    expect(get).toHaveBeenCalledWith(expect.stringMatching(/calendar\/NASDAQ$/), options);
    expect(get).toHaveBeenCalledWith(expect.stringMatching(/calendar\/IEX$/), options);
  });

  it('loads stocks in parallel without requesting calendars again', async () => {
    const { get, barHistory } = await createMarket(createBarRow(FRIDAY_SESSION_CLOSE - 60_000, 1), undefined);
    const SYMBOLS: string[] = Array.from({ length: 10 }, (_, i) => `SYMBOL${i}`);
    jest.useFakeTimers({ now: SATURDAY });
    await Promise.all(
      SYMBOLS.map((symbol: string) =>
        barHistory.getBars({ exchange: Exchange.Alpaca, symbol, feed: AlpacaFeed.Sip }, Timeframe._1Minute, 1000),
      ),
    );

    expect(get).not.toHaveBeenCalled();
  });
});

describe('alpaca stock splits', () => {
  function countBarRequests(get: jest.Mock<any>): number {
    return get.mock.calls.filter(([url]: any) => url.endsWith('/bars')).length;
  }

  function createMarketWithStockSplit(splitProcessDate: string, deleteBarHistory: jest.Mock<any>): any {
    const handledStockSplitIds: string[] = [];

    const get = jest.fn(async (url: string, config: any) => {
      if (url.endsWith('/corporate-actions')) {
        const isInSearchedPeriod: boolean = splitProcessDate >= config.params.start;
        const forwardSplits: unknown[] = isInSearchedPeriod ? [{ id: 'split-1', symbol: 'AAPL', process_date: splitProcessDate }] : [];
        return { data: { corporate_actions: { forward_splits: forwardSplits } }, headers: {} };
      }

      return { data: { bars: [], next_page_token: null }, headers: {} };
    });

    const database = {
      readBars: createBarReader([createBarRow(FRIDAY_SESSION_CLOSE - 60_000, 1)]),
      writeBars: async () => undefined,
      readLastBarFetchTime: async () => undefined,
      updateLastBarFetchTime: async () => undefined,
      deleteBarHistory,
      readHandledStockSplitIds: async () => [...handledStockSplitIds],
      writeHandledStockSplitIds: async (_symbol: string, splitIds: string[]) => {
        handledStockSplitIds.push(...splitIds);
      },
    };

    return { get, database, handledStockSplitIds, ...loadAlpaca(get, database) };
  }

  it.each([
    ['now on a first download', [], undefined, '2026-11-19'],
    [
      'the start of the last download',
      [createBarRow(Date.parse('2026-09-01T04:00:00Z'), 1)],
      Date.parse('2026-12-18T12:00:00Z'),
      '2026-11-18',
    ],
    [
      'the last stored bar when the start of the last download is unknown',
      [createBarRow(Date.parse('2026-09-01T04:00:00Z'), 1)],
      undefined,
      '2026-08-02',
    ],
  ])('searches stock splits from 30 days before %s', async (_searchStart, storedBars, lastBarFetchTime, expectedStartDate) => {
    const { get, database, barHistory } = createMarketWithStockSplit(
      '2026-12-09',
      jest.fn(async (): Promise<void> => undefined),
    );
    database.readBars = createBarReader(storedBars);
    database.readLastBarFetchTime = async () => lastBarFetchTime;
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Day, 1000, true);
    const splitRequest: any[] = get.mock.calls.find(([url]: any) => url.endsWith('/corporate-actions'));

    expect(splitRequest[1].params.start).toBe(expectedStartDate);
  });

  it('marks a recent stock split as handled on a first download, so that a later download keeps the new bars', async () => {
    const deleteBarHistory = jest.fn(async (): Promise<void> => undefined);
    const { database, barHistory } = createMarketWithStockSplit('2026-12-09', deleteBarHistory);
    database.readBars = jest.fn(database.readBars).mockResolvedValueOnce(createBars([], AAPL));
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);
    const deleteCountAfterFirstDownload: number = deleteBarHistory.mock.calls.length;
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);

    expect([deleteCountAfterFirstDownload, deleteBarHistory.mock.calls.length]).toEqual([1, 1]);
  });

  it('deletes the bars of a symbol only once for a stock split that Alpaca returns again', async () => {
    const deleteBarHistory = jest.fn(async (): Promise<void> => undefined);
    const { handledStockSplitIds, barHistory } = createMarketWithStockSplit('2026-12-18', deleteBarHistory);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);

    expect([deleteBarHistory.mock.calls.length, handledStockSplitIds]).toEqual([1, ['split-1']]);
  });

  it('downloads the whole history again after a stock split and returns none of the old bars', async () => {
    const { get, barHistory } = createMarketWithStockSplit(
      '2026-12-18',
      jest.fn(async (): Promise<void> => undefined),
    );
    jest.useFakeTimers({ now: SATURDAY });
    const bars: Bars = await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);
    const barRequest: any[] = get.mock.calls.find(([url]: any) => url.endsWith('/bars'));

    expect(bars.lengthAtIndex).toBe(0);
    expect(Date.parse(barRequest[1].params.start)).toBeLessThan(FRIDAY_SESSION_CLOSE - 60_000);
  });

  it('completes a history whose download after a stock split was interrupted, even right after the previous download', async () => {
    let lastBarFetchTime: number | undefined = SATURDAY - 60_000;

    const deleteBarHistory = jest.fn(async (): Promise<void> => {
      lastBarFetchTime = undefined;
    });

    const { get, database, alpaca, barHistory } = createMarketWithStockSplit('2026-12-18', deleteBarHistory);
    jest.spyOn(alpaca, 'wasMarketOpenDuring').mockReturnValue(true);
    database.readBars = createBarReader([createBarRow(Date.parse('2026-12-15T15:00:00Z'), 1)]);
    database.readLastBarFetchTime = async () => lastBarFetchTime;
    database.writeBars = jest.fn(database.writeBars).mockRejectedValueOnce(new Error('write failed'));
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);
    const barRequestCountBeforeSplit: number = countBarRequests(get);
    await expect(barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true)).rejects.toThrow('write failed');
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000);

    expect([barRequestCountBeforeSplit, countBarRequests(get)]).toEqual([0, 2]);
  });

  it('deletes the bars of a symbol for a stock split before the last stored bar that Alpaca published late', async () => {
    const deleteBarHistory = jest.fn(async (): Promise<void> => undefined);
    const { barHistory } = createMarketWithStockSplit('2026-12-08', deleteBarHistory);
    jest.useFakeTimers({ now: SATURDAY });
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);

    expect(deleteBarHistory).toHaveBeenCalledTimes(1);
  });

  it('deletes the bars again on the next download when deleting them failed, since a stock split counts as handled only afterwards', async () => {
    const deleteBarHistory = jest.fn(async (): Promise<void> => undefined).mockRejectedValueOnce(new Error('delete failed'));
    const { handledStockSplitIds, barHistory } = createMarketWithStockSplit('2026-12-18', deleteBarHistory);
    jest.useFakeTimers({ now: SATURDAY });
    await expect(barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true)).rejects.toThrow('delete failed');
    const handledStockSplitIdsAfterFailure: string[] = [...handledStockSplitIds];
    await barHistory.getBars(AAPL, Timeframe._1Minute, 1000, true);
    const deleteCount: number = deleteBarHistory.mock.calls.length;

    expect([handledStockSplitIdsAfterFailure, deleteCount, handledStockSplitIds]).toEqual([[], 2, ['split-1']]);
  });
});

describe('alpaca stock split cleanup', () => {
  it('checks every page before marking the cleanup done', async () => {
    const get = jest
      .fn<any>()
      .mockResolvedValueOnce({
        data: { corporate_actions: { forward_splits: [{ id: '1', symbol: 'AAPL' }] }, next_page_token: 'next' },
        headers: {},
      })
      .mockResolvedValueOnce({ data: { corporate_actions: { reverse_splits: [{ id: '2', symbol: 'MSFT' }] } }, headers: {} });

    const database = {
      readHadStockSplitCleanup: async () => false,
      readSymbolsWithBars: async () => ['AAPL', 'MSFT'],
      deleteBarHistory: jest.fn(async () => undefined),
      updateHadStockSplitCleanup: jest.fn(async () => undefined),
    };

    await loadAlpaca(get, database).alpaca.runMigrations();

    const [, secondRequest]: any[] = get.mock.calls[1];
    expect(secondRequest.params.page_token).toBe('next');
    expect(database.deleteBarHistory.mock.calls).toEqual([
      ['AAPL', Exchange.Alpaca],
      ['MSFT', Exchange.Alpaca],
    ]);
    expect(database.updateHadStockSplitCleanup).toHaveBeenCalled();
  });

  it('marks the cleanup done without asking Alpaca when no Alpaca symbols are stored', async () => {
    const get = jest.fn(async () => {
      throw new Error('Request failed with status code 401');
    });

    const database = {
      readHadStockSplitCleanup: async () => false,
      readSymbolsWithBars: jest.fn(async (_exchange: Exchange) => []),
      updateHadStockSplitCleanup: jest.fn(async () => undefined),
    };

    const { alpaca } = loadAlpaca(get, database);
    await alpaca.runMigrations();

    expect(database.readSymbolsWithBars).toHaveBeenCalledWith(Exchange.Alpaca);
    expect(get).not.toHaveBeenCalled();
    expect(database.updateHadStockSplitCleanup).toHaveBeenCalled();
  });
});
