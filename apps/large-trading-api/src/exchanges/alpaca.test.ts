import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Timeframe } from '@shared';

afterEach(() => {
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../data/database');
});

describe('alpaca bars', () => {
  it('fails when the bars cannot be downloaded', async () => {
    const get = jest.fn(async () => {
      throw new Error('bar download failed');
    });

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../data/database', () => ({ __esModule: true, default: {} }));
    let alpaca: any;

    jest.isolateModules(() => {
      alpaca = require('./alpaca').default;
    });

    await expect(alpaca.getBarsFromStartUntilNow('AAPL', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow('bar download failed');
  });
});
