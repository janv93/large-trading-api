import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';

function createAlpaca(get: jest.Mock<any>, database: any = {}): any {
  let alpaca: any;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
  jest.doMock('../data/database', () => ({ __esModule: true, default: database }));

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

    await expect(alpaca.fetchBarsFromStartUntilNow('AAPL', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow('bar download failed');
  });

  it('leaves out a bar that completes while its request is under way', async () => {
    const openTimes: number[] = [Date.UTC(2026, 2, 2, 15), Date.UTC(2026, 2, 2, 16)];

    const get = jest.fn(async () => {
      const bars = openTimes.map((openTime: number) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
      jest.setSystemTime(Date.now() + 1000);
      return { data: { bars, next_page_token: null }, headers: {} };
    });

    const alpaca: any = createAlpaca(get);
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 2, 17) - 500 });
    const bars: Bar[] = await alpaca.fetchBarsFromStartUntilNow('AAPL', openTimes[0], Timeframe._1Hour);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual([openTimes[0]]);
  });

  it('stores a bar only once it closed 30 s before the download, but still returns it', async () => {
    const openTimes: number[] = [Date.UTC(2026, 2, 2, 15), Date.UTC(2026, 2, 2, 16)];
    const writtenBars: Bar[] = [];

    const get = jest.fn(async () => {
      const bars = openTimes.map((openTime: number) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
      return { data: { bars, next_page_token: null }, headers: {} };
    });

    const database = {
      readBars: async () => [],
      writeBars: async (bars: Bar[]) => {
        writtenBars.push(...bars);
      },
    };

    const alpaca: any = createAlpaca(get, database);
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 2, 17) + 29_000 });
    const bars: Bar[] = await alpaca.getBars('AAPL', Timeframe._1Hour);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual(openTimes);
    expect(writtenBars.map((bar: Bar) => bar.times.open)).toEqual([openTimes[0]]);
  });

  it('downloads up to 10000 bars per request', async () => {
    const openTimes: number[] = Array.from({ length: 25_000 }, (_, index) => Date.UTC(2026, 0, 1) + index * 60_000);

    const get = jest.fn(async (_url: string, config: any) => {
      const limit = Number(config.params.limit ?? 1000);
      if (limit > 10_000) throw new Error('invalid limit');
      const firstIndex = Number(config.params.page_token ?? 0);
      const page: number[] = openTimes.slice(firstIndex, firstIndex + limit);
      const nextPageToken: string | null = firstIndex + limit < openTimes.length ? String(firstIndex + limit) : null;
      const bars = page.map((openTime: number) => ({ t: new Date(openTime).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 0, n: 0 }));
      return { data: { bars, next_page_token: nextPageToken }, headers: {} };
    });

    const alpaca: any = createAlpaca(get);
    const bars: Bar[] = await alpaca.fetchBarsFromStartUntilNow('AAPL', openTimes[0], Timeframe._1Minute);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual(openTimes);
    expect(get).toHaveBeenCalledTimes(3);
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

      const alpaca: any = createAlpaca(get);
      const allOpenTimes: number[] = openTimes.map((openTime: string) => Date.parse(openTime));
      jest.useFakeTimers({ now: Date.parse(closeTime) - 1 });
      const unfinishedBars: Bar[] = await alpaca.fetchBarsFromStartUntilNow('AAPL', allOpenTimes[0], timeframe);
      jest.setSystemTime(Date.parse(closeTime));
      const finishedBars: Bar[] = await alpaca.fetchBarsFromStartUntilNow('AAPL', allOpenTimes[0], timeframe);

      expect(unfinishedBars.map((bar: Bar) => bar.times.open)).toEqual(allOpenTimes.slice(0, -1));
      expect(finishedBars.map((bar: Bar) => bar.times.open)).toEqual(allOpenTimes);
    },
  );
});

describe('alpaca stock split cleanup', () => {
  it('marks the cleanup done without asking Alpaca when no Alpaca symbols are stored', async () => {
    const get = jest.fn(async () => {
      throw new Error('Request failed with status code 401');
    });

    const database = {
      readHadStockSplitCleanup: async () => false,
      readSymbolsWithBars: jest.fn(async (_exchange: Exchange) => []),
      updateHadStockSplitCleanup: jest.fn(async () => undefined),
    };

    const alpaca: any = createAlpaca(get, database);
    await alpaca.deleteStockSplitSymbols();

    expect(database.readSymbolsWithBars).toHaveBeenCalledWith(Exchange.Alpaca);
    expect(get).not.toHaveBeenCalled();
    expect(database.updateHadStockSplitCleanup).toHaveBeenCalled();
  });
});
