import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed } from '@shared';

let binanceUsedWeight: number;
let alpacaRemaining: number;
let kucoinRemaining: number;
let refusedRequestCount: number;
let storedBinanceRateLimit: any;

const database = {
  readBinanceRateLimit: async (): Promise<any> => storedBinanceRateLimit,
  updateBinanceRateLimit: async (rateLimit: any): Promise<void> => {
    storedBinanceRateLimit = { ...rateLimit, updatedAt: new Date(Date.now()) };
  },
};

const BINANCE_EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2410 }] };

function getDate(): string {
  return new Date(Date.now()).toUTCString();
}

function getAlpacaHeaders(remaining: number, resetInSeconds: number): unknown {
  return { date: getDate(), 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(Date.now() / 1000 + resetInSeconds) };
}

function getBinanceHeaders(): unknown {
  binanceUsedWeight += 2;
  return { date: getDate(), 'x-mbx-used-weight-1m': String(binanceUsedWeight) };
}

function getKucoinHeaders(): unknown {
  kucoinRemaining -= 5;
  return { 'gw-ratelimit-remaining': String(kucoinRemaining), 'gw-ratelimit-reset': '30000' };
}

function getResponse(url: string): { data: unknown; headers: unknown } {
  if (url.includes('/exchangeInfo')) return { data: BINANCE_EXCHANGE_INFO, headers: {} };
  if (url.includes('/fundingRate')) return { data: [], headers: { date: getDate() } };
  if (url.includes('fapi.binance.com')) return { data: [], headers: getBinanceHeaders() };
  if (url.includes('kucoin')) return { data: { code: '200000', data: [] }, headers: getKucoinHeaders() };

  if (url.includes('/calendar')) {
    const calendar = [{ core_start: '2026-12-18T09:30:00-05:00', core_end: '2026-12-18T16:00:00-05:00' }];
    return { data: { calendar }, headers: getAlpacaHeaders(999, 1) };
  }

  alpacaRemaining -= 1;
  if (url.includes('/corporate-actions')) return { data: { corporate_actions: {} }, headers: getAlpacaHeaders(alpacaRemaining, 60) };
  return { data: { trades: {} }, headers: getAlpacaHeaders(alpacaRemaining, 60) };
}

const get = jest.fn(async (url: string) => {
  if (refusedRequestCount > 0) {
    refusedRequestCount--;
    throw { response: { status: 429, headers: { date: getDate() } } };
  }

  return getResponse(url);
});

function loadExchange(exchangeName: string): any {
  let exchange: any;
  jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
  jest.doMock('../../src/data/database', () => ({ __esModule: true, default: database }));

  jest.isolateModules(() => {
    exchange = require(`../../src/exchanges/${exchangeName}`).default;
  });

  return exchange;
}

function getRequestCount(path: string): number {
  return get.mock.calls.filter(([url]) => url.includes(path)).length;
}

beforeEach(() => {
  binanceUsedWeight = 2400;
  alpacaRemaining = 3;
  kucoinRemaining = 15;
  refusedRequestCount = 0;
  storedBinanceRateLimit = null;
  get.mockClear();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.useFakeTimers({ now: 0 });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../../src/data/database');
});

describe('rate limits', () => {
  it('follows the weight binance reports as used against the limit from its exchange info', async () => {
    const binance: any = loadExchange('binance');
    for (let i = 0; i < 7; i++) binance.fetchPriceTicks(1000);
    await jest.advanceTimersByTimeAsync(59_999);

    expect(getRequestCount('/ticker/price')).toBe(5);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/ticker/price')).toBe(6);
  });

  it('uses the stored binance limit without asking binance while it is less than a day old', async () => {
    storedBinanceRateLimit = { interval: 'MINUTE', intervalNum: 1, limit: 2410, updatedAt: new Date(0) };
    const binance: any = loadExchange('binance');
    await binance.fetchPriceTicks(1000);

    expect([getRequestCount('/exchangeInfo'), getRequestCount('/ticker/price')]).toEqual([0, 1]);
  });

  it('asks binance for its limit again once the stored one is a day old and stores the answer', async () => {
    storedBinanceRateLimit = { interval: 'MINUTE', intervalNum: 1, limit: 2000, updatedAt: new Date(-86_400_001) };
    const binance: any = loadExchange('binance');
    await binance.fetchPriceTicks(1000);

    expect(getRequestCount('/exchangeInfo')).toBe(1);
    expect(storedBinanceRateLimit).toMatchObject({ limit: 2410, updatedAt: new Date(0) });
  });

  it('keeps using the stored binance limit when asking binance for it fails', async () => {
    storedBinanceRateLimit = { interval: 'MINUTE', intervalNum: 1, limit: 2410, updatedAt: new Date(-86_400_001) };
    refusedRequestCount = 1;
    const binance: any = loadExchange('binance');
    await binance.fetchPriceTicks(1000);

    expect([getRequestCount('/exchangeInfo'), getRequestCount('/ticker/price')]).toEqual([1, 1]);
  });

  it('gives binance funding downloads their own budget of 100 per five minutes', async () => {
    const binance: any = loadExchange('binance');
    for (let i = 0; i < 101; i++) binance.fetchFundingPayments('BTCUSDT', { startTime: 0, endTime: 1 });
    binance.fetchPriceTicks(1000);
    await jest.advanceTimersByTimeAsync(299_999);

    expect([getRequestCount('/fundingRate'), getRequestCount('/ticker/price')]).toEqual([100, 1]);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/fundingRate')).toBe(101);
  });

  it('waits for the binance funding window when binance refuses a funding request the app did not count, as after a restart', async () => {
    refusedRequestCount = 1;
    const binance: any = loadExchange('binance');
    for (let i = 0; i < 2; i++) binance.fetchFundingPayments('BTCUSDT', { startTime: 0, endTime: 1 });
    await jest.advanceTimersByTimeAsync(299_999);

    expect(getRequestCount('/fundingRate')).toBe(1);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/fundingRate')).toBe(3);
  });

  it('follows the remaining requests and the reset alpaca reports', async () => {
    const alpaca: any = loadExchange('alpaca');
    for (let i = 0; i < 5; i++) alpaca.fetchPriceTicks([], AlpacaFeed.Iex, 1000);
    await jest.advanceTimersByTimeAsync(59_999);

    expect(getRequestCount('/trades/latest')).toBe(3);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/trades/latest')).toBe(4);
  });

  it('waits a minute when alpaca refuses a request without reporting its budget', async () => {
    refusedRequestCount = 1;
    const alpaca: any = loadExchange('alpaca');
    for (let i = 0; i < 2; i++) alpaca.fetchPriceTicks([], AlpacaFeed.Iex, 1000);
    await jest.advanceTimersByTimeAsync(59_999);

    expect(getRequestCount('/trades/latest')).toBe(1);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/trades/latest')).toBe(3);
  });

  it('counts alpaca stock split checks against the market data budget and the calendar against its own', async () => {
    const alpaca: any = loadExchange('alpaca');
    for (let i = 0; i < 3; i++) alpaca.fetchPriceTicks([], AlpacaFeed.Iex, 1000);
    await jest.advanceTimersByTimeAsync(0);
    alpaca.fetchStockSplits(['AAPL']);
    await alpaca.init();
    await jest.advanceTimersByTimeAsync(59_999);

    expect([getRequestCount('/corporate-actions'), getRequestCount('/calendar')]).toEqual([0, 2]);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/corporate-actions')).toBe(1);
  });

  it('follows the remaining budget and the reset kucoin reports', async () => {
    const kucoin: any = loadExchange('kucoin');
    for (let i = 0; i < 5; i++) kucoin.fetchPriceTicks(1000);
    await jest.advanceTimersByTimeAsync(29_999);

    expect(getRequestCount('/allTickers')).toBe(3);

    await jest.advanceTimersByTimeAsync(1);

    expect(getRequestCount('/allTickers')).toBe(4);
  });
});
