import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../data/database');
});

describe.each([
  ['binance', 400, [], [1000]],
  ['alpaca', 190, { trades: {} }, [[], undefined, 1000]],
])('%s rate limit', (exchangeName: string, requestsPerMinute: number, responseData: unknown, latestPricesArguments: unknown[]) => {
  const get = jest.fn(async () => ({ data: responseData }));
  let exchange: any;

  beforeEach(() => {
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../data/database', () => ({ __esModule: true, default: {} }));
    jest.useFakeTimers();

    jest.isolateModules(() => {
      exchange = require(`./${exchangeName}`).default;
    });
  });

  it('never waits while requests stay below the limit within any minute', async () => {
    for (let request = 1; request <= requestsPerMinute + 1; request++) {
      exchange.fetchLatestPrices(...latestPricesArguments);
      await jest.advanceTimersByTimeAsync(0);

      expect(get).toHaveBeenCalledTimes(request);

      await jest.advanceTimersByTimeAsync(1000);
    }
  });

  it('spreads a burst over the following minutes at the limit per minute', async () => {
    for (let request = 0; request <= 2 * requestsPerMinute; request++) exchange.fetchLatestPrices(...latestPricesArguments);
    await jest.advanceTimersByTimeAsync(59_999);

    expect(get).toHaveBeenCalledTimes(requestsPerMinute);

    await jest.advanceTimersByTimeAsync(1);

    expect(get).toHaveBeenCalledTimes(2 * requestsPerMinute);

    await jest.advanceTimersByTimeAsync(59_999);

    expect(get).toHaveBeenCalledTimes(2 * requestsPerMinute);

    await jest.advanceTimersByTimeAsync(1);

    expect(get).toHaveBeenCalledTimes(2 * requestsPerMinute + 1);
  });
});
