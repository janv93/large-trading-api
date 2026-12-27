import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Exchange, Timeframe } from '@shared';
import { createBars, getOpenTimes, getRows } from '../bar-helpers';

const EXISTING_CONTRACT = { code: '200000', data: { symbol: 'XBTUSDTM' } };

let writtenOpenTimes: number[];

const emptyDatabase = {
  readLatestFundingPaymentTime: async () => undefined,
  writeFundingPayments: async () => undefined,
  readFundingPayments: async () => [],
  readBars: async (symbol: string, timeframe: Timeframe, exchange: Exchange) => createBars([], { exchange, symbol }, timeframe),
  readLastBarFetchTime: async () => undefined,
  updateLastBarFetchTime: async () => undefined,
  writeBars: async (bars: Bars) => {
    writtenOpenTimes.push(...getOpenTimes(bars));
  },
};

let contractAnswer: unknown;
let barsAnswer: unknown;
let fundingAnswer: unknown;
let klineOpenTimes: number[];
let barRequestDurationMs: number;
let arrangePage: (openTimes: number[]) => number[];

function getBarsAnswer(params: any): unknown {
  const startTime = Number(params.from);
  const endTime: number = Math.min(Number(params.to ?? Infinity), Date.now());
  const page: number[] = klineOpenTimes.filter((openTime: number) => openTime >= startTime && openTime <= endTime).slice(0, 200);
  if (barRequestDurationMs) jest.setSystemTime(Date.now() + barRequestDurationMs);
  return { code: '200000', data: arrangePage(page).map((openTime: number) => [openTime, 1, 1, 1, 1, 0]) };
}

function getAnswer(url: string, config?: any): unknown {
  if (url.includes('/contracts/')) return contractAnswer;
  if (url.includes('/kline/')) return barsAnswer ?? getBarsAnswer(config.params);
  return fundingAnswer;
}

const get = jest.fn(async (url: string, config?: any): Promise<{ data: unknown; headers: unknown }> => {
  const answer: unknown = getAnswer(url, config);
  if (answer instanceof Error) throw answer;
  return { data: answer, headers: {} };
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../../src/data/database');
});

describe('kucoin', () => {
  let kucoin: any;
  let barHistory: any;

  beforeEach(() => {
    contractAnswer = EXISTING_CONTRACT;
    barsAnswer = undefined;
    klineOpenTimes = [];
    barRequestDurationMs = 0;
    arrangePage = (openTimes) => openTimes;
    writtenOpenTimes = [];
    fundingAnswer = { code: '200000', data: null };
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../../src/data/database', () => ({ __esModule: true, default: emptyDatabase }));

    jest.isolateModules(() => {
      kucoin = require('../../src/exchanges/kucoin').default;
      barHistory = require('../../src/exchanges/bar-history').default;
    });
  });

  it('reads the prices and volume of a bar', async () => {
    const OPEN_TIME = Date.UTC(2026, 0, 1);
    barsAnswer = { code: '200000', data: [[OPEN_TIME, 1, 4, 0.5, 2, 100]] };
    const bars: Bars = await kucoin.fetchBarsFromStartUntilNow('XBTUSDTM', OPEN_TIME, Timeframe._1Hour);

    expect(getRows(bars)).toEqual([
      { openTime: OPEN_TIME, prices: { open: 1, high: 4, low: 0.5, close: 2 }, volume: 100, tradeCount: undefined, fundingRate: 0 },
    ]);
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    barRequestDurationMs = 1000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) - 500 });
    const bars: Bars = await kucoin.fetchBarsFromStartUntilNow('XBTUSDTM', klineOpenTimes[0], Timeframe._1Hour);

    expect(getOpenTimes(bars)).toEqual([klineOpenTimes[0]]);
  });

  it('stores a bar and returns it to backtests only once it closed 30 s before the download, but returns it to live trading before', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) + 29_000 });
    const XBTUSDTM = { exchange: Exchange.Kucoin, symbol: 'XBTUSDTM' };
    const backtestBars: Bars = await barHistory.getBars(XBTUSDTM, Timeframe._1Hour, 1000);
    const liveBars: Bars = await barHistory.getBars(XBTUSDTM, Timeframe._1Hour, 1000, true);

    expect(getOpenTimes(backtestBars)).toEqual([klineOpenTimes[0]]);
    expect(getOpenTimes(liveBars)).toEqual(klineOpenTimes);
    expect(writtenOpenTimes).toEqual([klineOpenTimes[0], klineOpenTimes[0]]);
  });

  it('downloads every bar since the start in pages of 200 bars', async () => {
    const HOURLY_OPEN_TIMES: number[] = Array.from({ length: 450 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60 * 60_000);
    klineOpenTimes = HOURLY_OPEN_TIMES.filter((_, i) => i < 300 || i >= 310);
    jest.useFakeTimers({ now: klineOpenTimes.at(-1)! + 60 * 60_000 });
    const bars: Bars = await kucoin.fetchBarsFromStartUntilNow('XBTUSDTM', Date.UTC(2015, 0, 1), Timeframe._1Hour);
    const barRequests: unknown[] = get.mock.calls.filter(([url]) => url.includes('/kline/'));

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes);
    expect(barRequests).toHaveLength(3);
  });

  it('keeps every bar once and in order when a page starts with its newest bar and repeats it', async () => {
    klineOpenTimes = Array.from({ length: 450 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60 * 60_000);
    jest.useFakeTimers({ now: klineOpenTimes.at(-1)! + 60 * 60_000 });
    arrangePage = (openTimes) => [...openTimes.slice(-1), ...[...openTimes].reverse()];

    const bars: Bars = await kucoin.fetchBarsFromStartUntilNow('XBTUSDTM', Date.UTC(2015, 0, 1), Timeframe._1Hour);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes);
    expect(get.mock.calls.filter(([url]) => url.includes('/kline/'))).toHaveLength(3);
  });

  it('treats only a contract that does not exist as an invalid symbol', async () => {
    const isExistingSymbolValid: boolean = await kucoin.isValidSymbol('XBTUSDTM');
    contractAnswer = { code: '404000', msg: 'The contract information you requested does not exist.' };
    const isMissingSymbolValid: boolean = await kucoin.isValidSymbol('NOTAREALM');

    expect([isExistingSymbolValid, isMissingSymbolValid]).toEqual([true, false]);
  });

  it('fails when the symbol cannot be checked', async () => {
    contractAnswer = new Error('network down');

    await expect(kucoin.isValidSymbol('XBTUSDTM')).rejects.toThrow('network down');
  });

  it('fails for a symbol that does not exist', async () => {
    contractAnswer = { code: '404000', msg: 'The contract information you requested does not exist.' };

    await expect(kucoin.fetchBarsFromStartUntilNow('NOTAREALM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow('Invalid symbol');
  });

  it('fails when the exchange reports an error inside a successful answer for bars', async () => {
    barsAnswer = { code: '400100', msg: 'Parameter error' };

    await expect(kucoin.fetchBarsFromStartUntilNow('XBTUSDTM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow(
      /^Parameter error$/,
    );
  });

  it('fails when the exchange reports an error inside a successful answer for funding', async () => {
    fundingAnswer = { code: '404000', msg: 'This contract does not exist.' };
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 8, 1) });

    await expect(kucoin.getFundingRate('XBTUSDTM', Date.UTC(2026, 2, 1, 8), Date.UTC(2026, 2, 1, 8, 1) - 1)).rejects.toThrow(
      /^This contract does not exist\.$/,
    );
  });
});
