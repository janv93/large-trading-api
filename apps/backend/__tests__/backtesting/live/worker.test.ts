import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, BarPrices, Exchange, Timeframe } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';

function createBar(openTime: number, price: number): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: openTime },
    prices: { open: price, high: price, low: price, close: price },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}

function createPrices(open: number, high: number, low: number, close: number): BarPrices {
  return { open, high, low, close };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function startWorker(getFundingRate: (timeRange: LiveFundingTimeRange) => number | null) {
  const historical: Bar = createBar(0, 10);
  const published: Bar[][] = [];
  const strategyPrices: BarPrices[] = [];
  const backtesterPrices: BarPrices[] = [];
  const requestedStartTimes: number[] = [];
  const requestedFundingTimeRanges: LiveFundingTimeRange[] = [];
  let pushPriceTick!: (message: LivePriceTick) => void;
  let sendBars!: (bars: Bar[] | null) => void;
  let sendFundingRate!: (fundingRate: number | null) => void;
  let listening!: () => void;

  const isListening = new Promise<void>((resolve) => {
    listening = resolve;
  });

  const now = jest.spyOn(Date, 'now').mockReturnValue(60_000);
  const strategyModulePath: string = require.resolve('../../../src/strategies/example');

  const strategy = {
    stepSetSignals: jest.fn((bars: Bar[]) => {
      strategyPrices.push(structuredClone(bars.at(-1)!.prices));
    }),
  };

  const barsPort = {
    once: (_event: string, callback: typeof sendBars) => {
      sendBars = callback;
    },
    postMessage: (startTime: number) => requestedStartTimes.push(startTime),
  };

  const fundingPort = {
    once: (_event: string, callback: typeof sendFundingRate) => {
      sendFundingRate = callback;
    },
    postMessage: (timeRange: LiveFundingTimeRange) => {
      requestedFundingTimeRanges.push(timeRange);
      sendFundingRate(getFundingRate(timeRange));
    },
  };

  jest.doMock('worker_threads', () => ({
    workerData: { bars: [historical], strategyParams: {}, strategyModulePath, commission: 0, barsPort, fundingPort },
    parentPort: {
      on: (_event: string, callback: typeof pushPriceTick) => {
        pushPriceTick = callback;
        listening();
      },
      postMessage: (message: Bar[]) => published.push(structuredClone(message)),
    },
  }));

  jest.doMock('../../../src/strategies/example', () => ({ __esModule: true, default: jest.fn(() => strategy) }));

  jest.doMock('../../../src/backtesting/backtester/backtester', () => ({
    __esModule: true,
    default: jest.fn(() => ({
      stepCalcBacktestPerformance: (bars: Bar[]) => {
        backtesterPrices.push(structuredClone(bars.at(-1)!.prices));
      },
    })),
  }));

  jest.isolateModules(() => {
    require('../../../src/backtesting/live/worker');
  });

  await isListening;

  return {
    historical,
    published,
    strategyPrices,
    backtesterPrices,
    requestedStartTimes,
    requestedFundingTimeRanges,
    receivePriceTick: async (price: number, time: number): Promise<void> => {
      now.mockReturnValue(time);
      pushPriceTick({ price, time });
      await settle();
    },
    sendBars: async (bars: Bar[] | null): Promise<void> => {
      sendBars(bars);
      await settle();
    },
  };
}

describe('live worker', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.dontMock('worker_threads');
    jest.dontMock('../../../src/strategies/example');
    jest.dontMock('../../../src/backtesting/backtester/backtester');
  });

  it('answers every price with its changed bars, sends the active bar with its observed prices and requests missing bars until they arrive', async () => {
    const worker = await startWorker(() => 0);

    const OBSERVATIONS: LivePriceTick[] = [
      { price: 11, time: 60_000 },
      { price: 16, time: 70_000 },
      { price: 16, time: 75_000 },
      { price: 8, time: 80_000 },
      { price: 12, time: 90_000 },
      { price: 20, time: 120_000 },
      { price: 21, time: 120_000 },
      { price: 24, time: 120_000 },
    ];

    for (const observation of OBSERVATIONS) {
      await worker.receivePriceTick(observation.price, observation.time);
    }

    await worker.receivePriceTick(30, 240_000);
    expect(worker.requestedStartTimes).toEqual([180_000]);
    await worker.sendBars([createBar(180_000, 25)]);
    await worker.receivePriceTick(40, 360_000);
    await worker.sendBars(null);
    await worker.receivePriceTick(41, 361_000);
    expect(worker.requestedStartTimes).toEqual([180_000, 300_000, 300_000]);
    await worker.sendBars([createBar(300_000, 35)]);

    expect(worker.published[0]).toEqual([worker.historical]);

    expect(worker.published.slice(1).map((bars) => bars.map((b) => [b.times.open, b.prices]))).toEqual([
      [[60_000, createPrices(11, 11, 11, 11)]],
      [[60_000, createPrices(11, 16, 11, 16)]],
      [],
      [[60_000, createPrices(11, 16, 8, 8)]],
      [[60_000, createPrices(11, 16, 8, 12)]],
      [[120_000, createPrices(20, 20, 20, 20)]],
      [[120_000, createPrices(20, 21, 20, 21)]],
      [[120_000, createPrices(20, 24, 20, 24)]],
      [
        [180_000, createPrices(25, 25, 25, 25)],
        [240_000, createPrices(30, 30, 30, 30)],
      ],
      [],
      [
        [300_000, createPrices(35, 35, 35, 35)],
        [360_000, createPrices(41, 41, 41, 41)],
      ],
    ]);

    const expectedPrices = [10, 11, 16, 8, 12, 20, 21, 24, 25, 30, 35, 41].map((value) => createPrices(value, value, value, value));

    expect(worker.strategyPrices).toEqual(expectedPrices);
    expect(worker.backtesterPrices).toEqual(expectedPrices);
  });

  it('finalizes a completed bar with its funding and skips prices until the funding arrives', async () => {
    let isFundingAvailable: boolean = false;
    const worker = await startWorker(() => (isFundingAvailable ? 0.001 : null));

    await worker.receivePriceTick(11, 60_000);
    await worker.receivePriceTick(14, 180_000);
    expect(worker.requestedStartTimes).toEqual([]);
    isFundingAvailable = true;
    await worker.receivePriceTick(15, 181_000);
    await worker.sendBars([createBar(120_000, 12)]);

    expect(worker.requestedFundingTimeRanges).toEqual([
      { startTime: 60_000, endTime: 119_999 },
      { startTime: 60_000, endTime: 119_999 },
    ]);
    expect(worker.requestedStartTimes).toEqual([120_000]);
    expect(worker.strategyPrices.map((prices) => prices.close)).toEqual([10, 11, 12, 15]);

    expect(worker.published.slice(1).map((bars) => bars.map((b) => [b.times.open, b.fundingRate]))).toEqual([
      [[60_000, 0]],
      [],
      [
        [60_000, 0.001],
        [120_000, 0],
        [180_000, 0],
      ],
    ]);
  });

  it('asks for the funding since the previous bar completed when no bar traded in between', async () => {
    const worker = await startWorker(() => 0);

    await worker.receivePriceTick(11, 180_000);
    await worker.sendBars([]);
    await worker.receivePriceTick(12, 240_000);

    expect(worker.requestedStartTimes).toEqual([60_000]);
    expect(worker.requestedFundingTimeRanges).toEqual([{ startTime: 60_000, endTime: 239_999 }]);
  });
});
