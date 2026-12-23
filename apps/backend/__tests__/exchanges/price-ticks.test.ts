import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AxiosRequestConfig } from 'axios';

const BINANCE_EXCHANGE_INFO = { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 2400 }] };

afterEach(() => {
  jest.dontMock('axios');
  jest.dontMock('../../src/data/database');
});

describe.each([
  ['binance', [50]],
  ['kucoin', [50]],
  ['alpaca', [['AAPL'], undefined, 50]],
])('%s price ticks', (exchangeName: string, priceTicksArguments: unknown[]) => {
  it('gives up on a request that has not answered within the timeout', async () => {
    const get = jest.fn((url: string, config: AxiosRequestConfig) => {
      if (url.includes('/exchangeInfo')) return Promise.resolve({ data: BINANCE_EXCHANGE_INFO, headers: {} });
      return new Promise((_, reject) => config.signal!.addEventListener!('abort', () => reject(new Error('canceled'))));
    });

    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));

    jest.doMock('../../src/data/database', () => ({
      __esModule: true,
      default: { readBinanceRateLimit: async () => null, updateBinanceRateLimit: async () => undefined },
    }));

    let exchange: any;

    jest.isolateModules(() => {
      exchange = require(`../../src/exchanges/${exchangeName}`).default;
    });

    const startTime: number = Date.now();

    await expect(exchange.fetchPriceTicks(...priceTicksArguments)).rejects.toThrow('canceled');
    expect(Date.now() - startTime).toBeGreaterThanOrEqual(45);
  });
});
