import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, Timeframe } from '@shared';
import { createBarRow, createBars, getRows } from '../bar-helpers';
import { createZipFile } from './archive-helpers';
import FakeDatabase from './fake-database';

const BTCUSDT = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
const MONTH_OPEN_TIMES: number[] = [Date.UTC(2025, 11, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 1, 1), Date.UTC(2026, 2, 1)];
const EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2400 }] };

const EIGHT_HOUR_FUNDING_ENTRIES = Array.from({ length: 91 * 3 }, (_, i) => ({
  fundingTime: Date.UTC(2025, 11, 1) + i * 8 * 60 * 60_000,
  fundingRate: '1',
}));

describe('funding history', () => {
  let klineOpenTimes: number[];
  let fundingEntries: { fundingTime: number; fundingRate: string }[];
  let fundingPublishDelayMs: number;
  let isFundingUnavailable: boolean;
  let archivedFundingFiles: Map<string, string>;
  let database: FakeDatabase;
  let binance: any;
  let barHistory: any;
  let fundingHistory: any;

  const get = jest.fn(async (url: string, config?: any): Promise<any> => {
    if (url.endsWith('.zip')) return getArchiveResponse(url);
    if (url.includes('/exchangeInfo')) return { data: EXCHANGE_INFO, headers: {} };
    if (url.includes('kucoin')) return { data: { code: '200000', data: [] }, headers: {} };
    const { startTime = 0, endTime = Infinity } = config.params;

    if (url.includes('/fundingRate')) {
      if (isFundingUnavailable) throw new Error('funding download failed');
      const publishedEntries = fundingEntries.filter((entry) => entry.fundingTime + fundingPublishDelayMs <= Date.now());
      return { data: publishedEntries.filter((entry) => entry.fundingTime >= startTime && entry.fundingTime <= endTime), headers: {} };
    }

    const openTimes: number[] = klineOpenTimes.filter((openTime) => openTime >= startTime && openTime <= Math.min(endTime, Date.now()));
    return { data: openTimes.map((openTime) => [openTime, '1', '1', '1', '1', '0', 0, '0', 0]), headers: {} };
  });

  function getArchiveResponse(url: string): any {
    const csv: string | undefined = archivedFundingFiles.get(url.split('/').at(-1)!);
    return csv === undefined ? { status: 404 } : { status: 200, data: createZipFile(csv) };
  }

  async function getBarsWithFunding(startTime: number, timeframe: Timeframe): Promise<Bars> {
    const bars: Bars = await binance.getBarsFromStartUntilNow('BTCUSDT', startTime, timeframe);
    await fundingHistory.addFundingRates(bars, startTime);
    return bars;
  }

  function getFundingRequestConfigs(path: string): any[] {
    return get.mock.calls.filter(([url]) => url.endsWith(path)).map(([, config]) => config);
  }

  function getFundingRequestRanges(): number[][] {
    return getFundingRequestConfigs('/fundingRate').map((config) => [config.params.startTime, config.params.endTime]);
  }

  beforeEach(() => {
    klineOpenTimes = MONTH_OPEN_TIMES;
    fundingEntries = EIGHT_HOUR_FUNDING_ENTRIES;
    fundingPublishDelayMs = 0;
    isFundingUnavailable = false;
    archivedFundingFiles = new Map();
    database = new FakeDatabase();
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../../src/data/database', () => ({ __esModule: true, default: database }));

    jest.isolateModules(() => {
      binance = require('../../src/exchanges/binance').default;
      barHistory = require('../../src/exchanges/bar-history').default;
      fundingHistory = require('../../src/exchanges/funding-history').default;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.dontMock('axios');
    jest.dontMock('../../src/data/database');
  });

  it('returns no bars and does not ask for funding payments when no bar has traded since the start', async () => {
    klineOpenTimes = [];
    const bars: Bars = await getBarsWithFunding(Date.UTC(2026, 0, 1), Timeframe._1Hour);

    expect(bars.lengthAtIndex).toBe(0);
    expect(getFundingRequestRanges()).toEqual([]);
  });

  it('assigns funding to a short month only until the month ends', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });
    const bars: Bars = await getBarsWithFunding(Date.UTC(2026, 0, 1), Timeframe._1Month);

    expect(getRows(bars).map((b: any) => [b.openTime, b.fundingRate])).toEqual([
      [Date.UTC(2026, 0, 1), 31 * 3],
      [Date.UTC(2026, 1, 1), 28 * 3],
    ]);
  });

  it('downloads the funding history of a symbol only once across timeframes', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });
    await getBarsWithFunding(Date.UTC(2026, 0, 1), Timeframe._1Month);
    await getBarsWithFunding(Date.UTC(2026, 0, 1), Timeframe._1Day);

    expect(getFundingRequestRanges()).toEqual([
      [Date.UTC(2026, 0, 1), Date.UTC(2026, 2, 1) - 1],
      [Date.UTC(2026, 1, 28, 16) + 1, Date.UTC(2026, 2, 2) - 1],
    ]);
  });

  it('assigns older funding payments when a longer history is loaded later', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 1, 3) });
    await getBarsWithFunding(Date.UTC(2026, 0, 1), Timeframe._1Month);
    jest.setSystemTime(Date.UTC(2026, 2, 3, 12));
    const bars: Bars = await getBarsWithFunding(Date.UTC(2025, 11, 1), Timeframe._1Month);

    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([31 * 3, 31 * 3, 28 * 3]);
  });

  it('does not ask for funding payments before the next one is due', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9, 30) });
    await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 9, 45));
    const bars: Bars = await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);

    expect(getFundingRequestRanges()).toHaveLength(1);
    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([0, 1]);
  });

  it('assigns a funding payment that the exchange published late', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9)];
    fundingPublishDelayMs = 2 * 60 * 60_000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9, 30) });
    await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 10, 30));
    const bars: Bars = await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);

    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([0, 1, 0]);
  });

  it('asks the exchange once per hour between payments', async () => {
    const BAR_OPEN_TIMES: number[] = [Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 9), Date.UTC(2026, 2, 1, 9, 1)];
    const fundingRates: number[] = [];

    for (const barOpenTime of BAR_OPEN_TIMES) {
      jest.useFakeTimers({ now: barOpenTime + 60_000 });
      fundingRates.push(await fundingHistory.getFundingRate(BTCUSDT, barOpenTime, barOpenTime + 60_000 - 1));
    }

    expect(fundingRates).toEqual([1, 0, 0]);
    expect(getFundingRequestRanges()).toHaveLength(2);
  });

  it('has no funding left to download after live trading asked for every payment', async () => {
    const HISTORY_START_TIME: number = Date.UTC(2026, 1, 1, 1);
    klineOpenTimes = Array.from({ length: 48 }, (_, i) => HISTORY_START_TIME + i * 60 * 60_000);
    jest.useFakeTimers({ now: klineOpenTimes[24] });
    await getBarsWithFunding(HISTORY_START_TIME, Timeframe._1Hour);
    const liveRates: number[] = [];

    for (const barOpenTime of klineOpenTimes.slice(24, 40)) {
      jest.setSystemTime(barOpenTime + 60_000);
      liveRates.push(await fundingHistory.getFundingRate(BTCUSDT, barOpenTime, barOpenTime + 60_000 - 1));
    }

    const requestCountAfterLive: number = getFundingRequestRanges().length;
    const bars: Bars = await getBarsWithFunding(HISTORY_START_TIME, Timeframe._1Hour);

    expect(liveRates.filter((rate) => rate === 1)).toHaveLength(2);
    expect(requestCountAfterLive).toBe(17);
    expect(getFundingRequestRanges()).toHaveLength(requestCountAfterLive);
    expect(bars.fundingRates.slice(0, bars.lengthAtIndex).filter((rate) => rate === 1)).toHaveLength(4);
  });

  it('leaves out the funding payments of a long break that no backtest needs', async () => {
    const START_TIME: number = Date.UTC(2026, 2, 1, 8);
    database.fundingRanges = [{ startTime: 0, endTime: Date.UTC(2025, 2, 1) }];
    klineOpenTimes = [START_TIME];
    jest.useFakeTimers({ now: START_TIME + 60 * 60_000 });
    await getBarsWithFunding(START_TIME, Timeframe._1Hour);

    expect(getFundingRequestRanges()).toEqual([[START_TIME, START_TIME + 60 * 60_000 - 1]]);
  });

  it('returns a payment that comes before the next payment of the previous interval', async () => {
    fundingEntries = [...EIGHT_HOUR_FUNDING_ENTRIES, { fundingTime: Date.UTC(2026, 2, 1, 4), fundingRate: '1' }];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 0, 1) });
    await fundingHistory.getFundingRate(BTCUSDT, Date.UTC(2026, 2, 1, 0), Date.UTC(2026, 2, 1, 0, 1) - 1);
    jest.setSystemTime(Date.UTC(2026, 2, 1, 4, 1));
    const paidRate: number = await fundingHistory.getFundingRate(BTCUSDT, Date.UTC(2026, 2, 1, 4), Date.UTC(2026, 2, 1, 4, 1) - 1);

    expect(paidRate).toBe(1);
  });

  it('assigns a funding payment made while no bar traded to the next bar, in history, in missing bars and live', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7, 58), Date.UTC(2026, 2, 1, 8, 2)];
    const FIRST_BAR_CLOSE_TIME: number = Date.UTC(2026, 2, 1, 7, 59);
    const SECOND_BAR_CLOSE_TIME: number = Date.UTC(2026, 2, 1, 8, 3);
    jest.useFakeTimers({ now: SECOND_BAR_CLOSE_TIME + 30_000 });
    const historicalBars: Bars = await barHistory.getBars(BTCUSDT, Timeframe._1Minute, 1000);
    const missingBars: Bars = await getBarsWithFunding(FIRST_BAR_CLOSE_TIME, Timeframe._1Minute);
    const liveRate: number = await fundingHistory.getFundingRate(BTCUSDT, FIRST_BAR_CLOSE_TIME, SECOND_BAR_CLOSE_TIME - 1);

    expect(historicalBars.fundingRates.slice(0, historicalBars.lengthAtIndex)).toEqual([0, 1]);
    expect(missingBars.fundingRates.slice(0, missingBars.lengthAtIndex)).toEqual([1]);
    expect(liveRate).toBe(1);
  });

  it('downloads the funding payments again when they could not be stored', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9, 30) });
    jest.spyOn(database, 'writeFundingPayments').mockRejectedValueOnce(new Error('write failed'));

    await expect(getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour)).rejects.toThrow('write failed');
    const bars: Bars = await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);
    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([0, 1]);
  });

  it('downloads the funding payments again when they were deleted while the backend runs', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9, 30) });
    await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);
    database.deleteFundingPayments();
    const bars: Bars = await getBarsWithFunding(klineOpenTimes[0], Timeframe._1Hour);

    expect(bars.fundingRates.slice(0, bars.lengthAtIndex)).toEqual([0, 1]);
  });

  it('stores no funding payments when the download of a part of them failed', async () => {
    const HOUR_MS = 60 * 60_000;
    const START_TIME: number = Date.UTC(2025, 11, 2);
    const END_TIME: number = Date.UTC(2026, 1, 20);
    database.fundingRanges = [{ startTime: Date.UTC(2026, 0, 10), endTime: Date.UTC(2026, 0, 11) }];
    jest.useFakeTimers({ now: END_TIME + HOUR_MS });
    const writeFundingPayments = jest.spyOn(database, 'writeFundingPayments');
    const fetchFundingPayments: any = binance.fetchFundingPayments.bind(binance);

    jest.spyOn(binance, 'fetchFundingPayments').mockImplementation(async (symbol: any, timeRange: any) => {
      if (timeRange.startTime === START_TIME) throw new Error('funding download failed');
      return fetchFundingPayments(symbol, timeRange);
    });

    await expect(fundingHistory.getFundingRate(BTCUSDT, START_TIME, END_TIME)).rejects.toThrow('funding download failed');
    await jest.advanceTimersByTimeAsync(1000);
    expect(writeFundingPayments).not.toHaveBeenCalled();
  });

  it('fails when the funding payments cannot be downloaded', async () => {
    isFundingUnavailable = true;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });

    await expect(getBarsWithFunding(Date.UTC(2026, 0, 1), Timeframe._1Month)).rejects.toThrow('funding download failed');
  });

  it('adds up the payments of a time range including one at its last moment', async () => {
    const [FIRST_PAYMENT_TIME, SECOND_PAYMENT_TIME] = [Date.UTC(2026, 2, 1), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: SECOND_PAYMENT_TIME + 60_000 });

    expect(await fundingHistory.getFundingRate(BTCUSDT, FIRST_PAYMENT_TIME, SECOND_PAYMENT_TIME)).toBe(2);
  });

  it('asks each exchange for its own payments when both have a symbol with the same name', async () => {
    const START_TIME: number = Date.UTC(2026, 2, 1, 9);
    jest.useFakeTimers({ now: START_TIME + 60_000 });
    await fundingHistory.getFundingRate(BTCUSDT, START_TIME, START_TIME + 60_000 - 1);
    await fundingHistory.getFundingRate({ exchange: Exchange.Kucoin, symbol: 'BTCUSDT' }, START_TIME, START_TIME + 60_000 - 1);

    expect([getFundingRequestConfigs('/fundingRate').length, getFundingRequestConfigs('/funding-rates').length]).toEqual([1, 1]);
  });

  describe('archive', () => {
    const START_TIME: number = Date.UTC(2025, 0, 1);
    const END_TIME: number = Date.UTC(2026, 2, 1);

    function createArchivedFundingFile(year: number, month: number): void {
      const PAYMENTS_PER_DAY = 3;
      const paymentCount: number = new Date(Date.UTC(year, month, 0)).getUTCDate() * PAYMENTS_PER_DAY;
      const firstTime: number = Date.UTC(year, month - 1);
      const rows: string[] = Array.from({ length: paymentCount }, (_, i) => `${firstTime + i * 8 * 60 * 60_000},8,0.01`);
      const csv: string = ['calc_time,funding_interval_hours,last_funding_rate', ...rows, ''].join('\n');
      archivedFundingFiles.set(`BTCUSDT-fundingRate-${year}-${String(month).padStart(2, '0')}.zip`, csv);
    }

    beforeEach(() => {
      jest.useFakeTimers({ now: END_TIME });
      fundingEntries = Array.from({ length: 500 * 3 }, (_, i) => ({ fundingTime: START_TIME + i * 8 * 60 * 60_000, fundingRate: '1' }));
    });

    it('takes a long history from monthly files and asks the exchange only for months without one', async () => {
      for (let month = 1; month <= 12; month++) {
        if (month !== 6) createArchivedFundingFile(2025, month);
      }

      const fundingRate: number = await fundingHistory.getFundingRate(BTCUSDT, START_TIME, END_TIME - 1);

      expect(getFundingRequestRanges()).toEqual([
        [Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1) - 1],
        [Date.UTC(2026, 0, 1), END_TIME - 1],
      ]);

      expect(fundingRate).toBeCloseTo((365 - 30) * 3 * 0.01 + (30 + 31 + 28) * 3);
    });

    it('takes only the payments of the requested time from the first monthly file', async () => {
      const MIDDLE_OF_MONTH: number = Date.UTC(2025, 0, 16);
      createArchivedFundingFile(2025, 1);
      const writeFundingPayments = jest.spyOn(database, 'writeFundingPayments');
      await fundingHistory.getFundingRate(BTCUSDT, MIDDLE_OF_MONTH, END_TIME - 1);
      const times: number[] = writeFundingPayments.mock.calls.flatMap(([, , payments]) => payments.map((payment) => payment.time));

      expect(times[0]).toBe(MIDDLE_OF_MONTH);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(new Set(times).size).toBe((END_TIME - MIDDLE_OF_MONTH) / (8 * 60 * 60_000));
    });

    it('asks the exchange when all payments fit into one request or the exchange is KuCoin', async () => {
      await fundingHistory.getFundingRate(BTCUSDT, Date.UTC(2025, 10, 1), END_TIME - 1);
      await fundingHistory.getFundingRate({ exchange: Exchange.Kucoin, symbol: 'XBTUSDTM' }, START_TIME, END_TIME - 1);

      expect(get.mock.calls.filter(([url]) => url.endsWith('.zip'))).toEqual([]);
    });
  });

  it('has no funding for a stock and asks no exchange for it', async () => {
    const SPY = { exchange: Exchange.Alpaca, symbol: 'SPY', feed: AlpacaFeed.Iex };
    const bars: Bars = createBars([createBarRow(0, 10)], SPY);
    const rowsBefore: any[] = getRows(bars);
    await fundingHistory.addFundingRates(bars);

    expect(getRows(bars)).toEqual(rowsBefore);
    expect(await fundingHistory.getFundingRate(SPY, 0, 59_999)).toBe(0);
    expect(get).not.toHaveBeenCalled();
  });
});
