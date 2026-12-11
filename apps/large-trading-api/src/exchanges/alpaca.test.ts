import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Timeframe } from '@shared';

function createAlpaca(get: jest.Mock<any>): any {
  let alpaca: any;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
  jest.doMock('../data/database', () => ({ __esModule: true, default: {} }));

  jest.isolateModules(() => {
    alpaca = require('./alpaca').default;
  });

  return alpaca;
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../data/database');
});

describe('alpaca bars', () => {
  it('fails when the bars cannot be downloaded', async () => {
    const get = jest.fn(async () => {
      throw new Error('bar download failed');
    });

    const alpaca: any = createAlpaca(get);

    await expect(alpaca.getBarsFromStartUntilNow('AAPL', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow('bar download failed');
  });

  it.each([
    [Timeframe._1Month, '1Month', ['2025-12-01T05:00:00Z', '2026-01-01T05:00:00Z'], '2026-02-01T05:00:00Z'],
    [Timeframe._3Months, '3Month', ['2025-07-01T04:00:00Z', '2025-10-01T04:00:00Z'], '2026-01-01T05:00:00Z'],
    [Timeframe._6Months, '6Month', ['2025-01-01T05:00:00Z', '2025-07-01T04:00:00Z'], '2026-01-01T05:00:00Z'],
  ])(
    'downloads %s bars and leaves out the last one until it has ended in New York',
    async (timeframe, alpacaTimeframe, openTimes, closeTime) => {
      const get = jest.fn(async (url: string) => {
        if (new URL(url).searchParams.get('timeframe') !== alpacaTimeframe) throw new Error('invalid timeframe');
        return { data: { bars: openTimes.map((t: string) => ({ t, o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 })), next_page_token: null } };
      });

      const alpaca: any = createAlpaca(get);
      const allOpenTimes: number[] = openTimes.map((openTime: string) => Date.parse(openTime));
      jest.useFakeTimers({ now: Date.parse(closeTime) - 1 });
      const unfinishedBars: Bar[] = await alpaca.getBarsFromStartUntilNow('AAPL', allOpenTimes[0], timeframe);
      jest.setSystemTime(Date.parse(closeTime));
      const finishedBars: Bar[] = await alpaca.getBarsFromStartUntilNow('AAPL', allOpenTimes[0], timeframe);

      expect(unfinishedBars.map((bar: Bar) => bar.times.open)).toEqual(allOpenTimes.slice(0, -1));
      expect(finishedBars.map((bar: Bar) => bar.times.open)).toEqual(allOpenTimes);
    },
  );
});
