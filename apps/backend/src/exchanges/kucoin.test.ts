import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Timeframe } from '@shared';

const existingContract = { code: '200000', data: { symbol: 'XBTUSDTM' } };

let writtenBars: Bar[];

const emptyDatabase = {
  readLatestFundingPaymentTime: async () => undefined,
  writeFundingPayments: async () => undefined,
  readFundingPayments: async () => [],
  readBars: async () => [],
  writeBars: async (bars: Bar[]) => {
    writtenBars.push(...bars);
  },
};

let contractAnswer: unknown;
let barsAnswer: unknown;
let fundingAnswer: unknown;
let klineOpenTimes: number[];
let barRequestDurationMs: number;

function getBarsAnswer(url: string): unknown {
  const searchParams: URLSearchParams = new URL(url).searchParams;
  const startTime = Number(searchParams.get('from'));
  const endTime: number = Math.min(Number(searchParams.get('to') ?? Infinity), Date.now());
  const page: number[] = klineOpenTimes.filter((openTime: number) => openTime >= startTime && openTime <= endTime).slice(0, 200);
  if (barRequestDurationMs) jest.setSystemTime(Date.now() + barRequestDurationMs);
  return { code: '200000', data: page.map((openTime: number) => [openTime, 1, 1, 1, 1, 0]) };
}

function getAnswer(url: string): unknown {
  if (url.includes('/contracts/')) return contractAnswer;
  if (url.includes('/kline/')) return barsAnswer ?? getBarsAnswer(url);
  return fundingAnswer;
}

const get = jest.fn(async (url: string): Promise<{ data: unknown; headers: unknown }> => {
  const answer: unknown = getAnswer(url);
  if (answer instanceof Error) throw answer;
  return { data: answer, headers: {} };
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../data/database');
});

describe('kucoin', () => {
  let kucoin: any;

  beforeEach(() => {
    contractAnswer = existingContract;
    barsAnswer = undefined;
    klineOpenTimes = [];
    barRequestDurationMs = 0;
    writtenBars = [];
    fundingAnswer = { code: '200000', data: null };
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../data/database', () => ({ __esModule: true, default: emptyDatabase }));

    jest.isolateModules(() => {
      kucoin = require('./kucoin').default;
    });
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    barRequestDurationMs = 1000;
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) - 500 });
    const bars: Bar[] = await kucoin.getBarsFromStartUntilNow('XBTUSDTM', klineOpenTimes[0], Timeframe._1Hour);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual([klineOpenTimes[0]]);
  });

  it('stores a bar only once it closed 30 s before the download, but still returns it', async () => {
    klineOpenTimes = [Date.UTC(2026, 2, 1, 7), Date.UTC(2026, 2, 1, 8)];
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 9) + 29_000 });
    const bars: Bar[] = await kucoin.initBarsDatabase('XBTUSDTM', Timeframe._1Hour);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual(klineOpenTimes);
    expect(writtenBars.map((bar: Bar) => bar.times.open)).toEqual([klineOpenTimes[0]]);
  });

  it('downloads every bar since the start in pages of 200 bars', async () => {
    const hourlyOpenTimes: number[] = Array.from({ length: 450 }, (_, index) => Date.UTC(2026, 0, 1) + index * 60 * 60_000);
    klineOpenTimes = hourlyOpenTimes.filter((_, index) => index < 300 || index >= 310);
    jest.useFakeTimers({ now: klineOpenTimes.at(-1)! + 60 * 60_000 });
    const bars: Bar[] = await kucoin.getBarsFromStartUntilNow('XBTUSDTM', Date.UTC(2015, 0, 1), Timeframe._1Hour);
    const barRequests: unknown[] = get.mock.calls.filter(([url]) => url.includes('/kline/'));

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual(klineOpenTimes);
    expect(barRequests).toHaveLength(3);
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

    await expect(kucoin.getBarsFromStartUntilNow('NOTAREALM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow('Invalid symbol');
  });

  it('fails when the exchange reports an error inside a successful answer for bars', async () => {
    barsAnswer = { code: '400100', msg: 'Parameter error' };

    await expect(kucoin.getBarsFromStartUntilNow('XBTUSDTM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow(/^Parameter error$/);
  });

  it('fails when the exchange reports an error inside a successful answer for funding', async () => {
    fundingAnswer = { code: '404000', msg: 'This contract does not exist.' };
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 8, 1) });

    await expect(kucoin.getFundingRate('XBTUSDTM', Date.UTC(2026, 2, 1, 8), Timeframe._1Minute)).rejects.toThrow(
      /^This contract does not exist\.$/,
    );
  });
});
