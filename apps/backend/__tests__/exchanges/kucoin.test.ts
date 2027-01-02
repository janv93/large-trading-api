import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Exchange, Timeframe } from '@shared';
import { getOpenTimes, getRows } from '../bar-helpers';
import FakeDatabase from './fake-database';

const EXISTING_CONTRACT = { code: '200000', data: { symbol: 'XBTUSDTM' } };

let contractAnswer: unknown;
let barsAnswer: unknown;
let getFundingAnswer: (params: any) => unknown;
let klineOpenTimes: number[];
let barRequestDurationMs: number;
let arrangeResponse: (openTimes: number[]) => number[];

function getBarsAnswer(params: any): unknown {
  const startTime = Number(params.from ?? 0);
  const endTime: number = Math.min(Number(params.to ?? Infinity), Date.now());
  const openedBars: number[] = klineOpenTimes.filter((openTime: number) => openTime >= startTime && openTime <= endTime);
  const responseOpenTimes: number[] = params.from === undefined ? openedBars.slice(-200) : openedBars.slice(0, 200);
  if (barRequestDurationMs) jest.setSystemTime(Date.now() + barRequestDurationMs);
  return { code: '200000', data: arrangeResponse(responseOpenTimes).map((openTime: number) => [openTime, 1, 1, 1, 1, 0]) };
}

function getAnswer(url: string, config?: any): unknown {
  if (url.includes('/contracts/')) return contractAnswer;
  if (url.includes('/kline/')) return barsAnswer ?? getBarsAnswer(config.params);
  return getFundingAnswer(config.params);
}

const get = jest.fn(async (url: string, config?: any): Promise<any> => {
  if (url.endsWith('.zip')) return { status: 404 };
  const answer: unknown = getAnswer(url, config);
  if (answer instanceof Error) throw answer;
  return { data: answer, headers: {} };
});

function countRangeRequests(): number {
  return get.mock.calls.filter(([url, config]) => url.includes('/kline/') && config.params.to !== undefined).length;
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../../src/data/database');
});

describe('kucoin', () => {
  let kucoin: any;
  let barHistory: any;
  let database: FakeDatabase;

  beforeEach(() => {
    contractAnswer = EXISTING_CONTRACT;
    barsAnswer = undefined;
    klineOpenTimes = [];
    barRequestDurationMs = 0;
    arrangeResponse = (openTimes) => openTimes;
    database = new FakeDatabase();
    getFundingAnswer = () => ({ code: '200000', data: null });
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../../src/data/database', () => ({ __esModule: true, default: database }));

    jest.isolateModules(() => {
      kucoin = require('../../src/exchanges/kucoin').default;
      barHistory = require('../../src/exchanges/bar-history').default;
    });
  });

  it('reads the prices and volume of a bar', async () => {
    const OPEN_TIME = Date.UTC(2026, 0, 1);
    barsAnswer = { code: '200000', data: [[OPEN_TIME, 1, 4, 0.5, 2, 100]] };
    jest.useFakeTimers({ now: OPEN_TIME + 60 * 60_000 });
    const bars: Bars = await kucoin.getBarsFromStartUntilNow('XBTUSDTM', OPEN_TIME, Timeframe._1Hour);

    expect(getRows(bars)).toEqual([
      { openTime: OPEN_TIME, prices: { open: 1, high: 4, low: 0.5, close: 2 }, volume: 100, tradeCount: undefined, fundingRate: 0 },
    ]);
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    barRequestDurationMs = 1000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) - 500 });
    const bars: Bars = await kucoin.getBarsFromStartUntilNow('XBTUSDTM', klineOpenTimes[0], Timeframe._1Hour);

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
    expect(database.writtenOpenTimes).toEqual([klineOpenTimes[0]]);
  });

  it('requests 200 bars for every part of the time range', async () => {
    const HOURLY_OPEN_TIMES: number[] = Array.from({ length: 450 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60 * 60_000);
    klineOpenTimes = HOURLY_OPEN_TIMES.filter((_, i) => i < 300 || i >= 310);
    jest.useFakeTimers({ now: klineOpenTimes.at(-1)! + 60 * 60_000 });
    const bars: Bars = await kucoin.getBarsFromStartUntilNow('XBTUSDTM', klineOpenTimes[0], Timeframe._1Hour);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes);
    expect(countRangeRequests()).toBe(3);
  });

  it('keeps every bar once and in order when a response starts with its newest bar and repeats it', async () => {
    klineOpenTimes = Array.from({ length: 450 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60 * 60_000);
    jest.useFakeTimers({ now: klineOpenTimes.at(-1)! + 60 * 60_000 });
    arrangeResponse = (openTimes) => [...openTimes.slice(-1), ...[...openTimes].reverse()];

    const bars: Bars = await kucoin.getBarsFromStartUntilNow('XBTUSDTM', klineOpenTimes[0], Timeframe._1Hour);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes);
    expect(countRangeRequests()).toBe(3);
  });

  it('finds the newest bars of a contract that stopped trading long ago with a few requests', async () => {
    klineOpenTimes = Array.from({ length: 1000 }, (_, i) => Date.UTC(2024, 0, 1) + i * 60 * 60_000);
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    const bars: Bars = await barHistory.getBars({ exchange: Exchange.Kucoin, symbol: 'XBTUSDTM' }, Timeframe._1Hour, 500);

    expect(getOpenTimes(bars)).toEqual(klineOpenTimes.slice(500));
    expect(get.mock.calls.filter(([url]) => url.includes('/kline/')).length).toBeLessThan(6);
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

    const NOTAREALM = { exchange: Exchange.Kucoin, symbol: 'NOTAREALM' };
    await expect(barHistory.getBars(NOTAREALM, Timeframe._1Minute, 1000)).rejects.toThrow('Invalid symbol');
  });

  it('fails when the exchange reports an error inside a successful answer for bars', async () => {
    barsAnswer = { code: '400100', msg: 'Parameter error' };

    await expect(kucoin.getBarsFromStartUntilNow('XBTUSDTM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow(/^Parameter error$/);
  });

  it('fails when the exchange reports an error inside a successful answer for funding', async () => {
    getFundingAnswer = () => ({ code: '404000', msg: 'This contract does not exist.' });

    await expect(kucoin.fetchFundingPayments('XBTUSDTM', { startTime: 0, endTime: 1 })).rejects.toThrow(/^This contract does not exist\.$/);
  });

  it('reads every funding payment of a time range that has more of them than fit in one request, oldest first', async () => {
    const PAYMENT_TIMES: number[] = Array.from({ length: 250 }, (_, i) => i * 8 * 60 * 60_000);

    getFundingAnswer = ({ from, to }) => {
      const newestTimes: number[] = PAYMENT_TIMES.filter((time) => time >= from && time <= to).slice(-100);
      return { code: '200000', data: newestTimes.reverse().map((timepoint) => ({ timepoint, fundingRate: 0.0001 })) };
    };

    const fundingPayments: any[] = await kucoin.fetchFundingPayments('XBTUSDTM', { startTime: 0, endTime: PAYMENT_TIMES[249] });

    expect(fundingPayments).toEqual(PAYMENT_TIMES.slice(0, -1).map((time) => ({ time, rate: 0.0001 })));
  });
});
