import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Timeframe } from '@shared';

const monthOpenTimes: number[] = [
  Date.UTC(2025, 10, 1),
  Date.UTC(2025, 11, 1),
  Date.UTC(2026, 0, 1),
  Date.UTC(2026, 1, 1),
  Date.UTC(2026, 2, 1),
];

let klineOpenTimes: number[] = monthOpenTimes;

const fundingEntries = [
  { fundingTime: Date.UTC(2026, 0, 15, 8), fundingRate: '0.0001' },
  { fundingTime: Date.UTC(2026, 1, 28, 16), fundingRate: '0.0002' },
  { fundingTime: Date.UTC(2026, 2, 1, 8), fundingRate: '0.0004' },
];

async function get(url: string, config?: any): Promise<{ data: unknown }> {
  if (config) {
    const { startTime, endTime } = config.params;
    return { data: fundingEntries.filter((entry) => entry.fundingTime >= startTime && entry.fundingTime <= endTime) };
  }

  const searchParams: URLSearchParams = new URL(url).searchParams;
  const startTime = Number(searchParams.get('startTime'));
  const openedBars: number[] = klineOpenTimes.filter((openTime: number) => openTime >= startTime && openTime <= Date.now());
  const page: number[] = openedBars.slice(0, Number(searchParams.get('limit')));
  return { data: page.map((openTime: number) => [openTime, '1', '1', '1', '1', '0', 0, '0', 0]) };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../data/database');
});

describe('binance bars', () => {
  let binance: any;

  beforeEach(() => {
    klineOpenTimes = monthOpenTimes;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../data/database', () => ({ __esModule: true, default: {} }));

    jest.isolateModules(() => {
      binance = require('./binance').default;
    });
  });

  it('leaves out a 31-day month until it has ended', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 31, 12) });
    const bars: Bar[] = await binance.getBarsFromStartUntilNow('BTCUSDT', monthOpenTimes[0], Timeframe._1Month);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual([Date.UTC(2025, 10, 1), Date.UTC(2025, 11, 1)]);
  });

  it('assigns funding to a short month only until the month ends', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 3, 12) });
    const bars: Bar[] = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Month);

    expect(bars.map((bar: Bar) => [bar.times.open, bar.fundingRate])).toEqual([
      [Date.UTC(2026, 0, 1), 0.0001],
      [Date.UTC(2026, 1, 1), 0.0002],
    ]);
  });

  it('fetches a missing February as soon as it has ended', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 0, 0, 5) });
    const bars: Bar[] = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 1, 1), Timeframe._1Month);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual([Date.UTC(2026, 1, 1)]);
  });

  it('fetches page after page until a page is not full', async () => {
    klineOpenTimes = Array.from({ length: 2500 }, (_, index) => Date.UTC(2026, 0, 1) + index * 60_000);
    jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) + 2500 * 60_000 });
    const bars: Bar[] = await binance.getBarsFromStartUntilNow('BTCUSDT', Date.UTC(2026, 0, 1), Timeframe._1Minute);

    expect(bars.map((bar: Bar) => bar.times.open)).toEqual(klineOpenTimes);
  });
});
