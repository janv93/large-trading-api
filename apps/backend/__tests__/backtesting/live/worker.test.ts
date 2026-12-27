import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { BarPrices, Bars, decodeBars, encodeBars } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';
import { createBarRow, createBars, createPrices, getRows } from '../../bar-helpers';

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function startWorker(getFundingRate: (timeRange: LiveFundingTimeRange) => number | null) {
  const historical: any = createBarRow(0, 10);
  const published: any[][] = [];
  const strategyPrices: BarPrices[] = [];
  const backtesterPrices: BarPrices[] = [];
  const requestedStartTimes: number[] = [];
  const requestedFundingTimeRanges: LiveFundingTimeRange[] = [];
  let pushPriceTick!: (message: LivePriceTick) => void;
  let sendBars!: (encodedBars: Uint8Array | null) => void;
  let sendFundingRate!: (fundingRate: number | null) => void;
  let listening!: () => void;

  const isListening = new Promise<void>((resolve) => {
    listening = resolve;
  });

  const now = jest.spyOn(Date, 'now').mockReturnValue(60_000);
  const strategyModulePath: string = require.resolve('../../../src/strategies/example');

  const strategy = {
    stepSetSignals: jest.fn((bars: Bars) => {
      strategyPrices.push(bars.getPrices(bars.index));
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
    workerData: {
      encodedBars: encodeBars(createBars([historical])),
      strategyParams: {},
      strategyModulePath,
      commission: 0,
      barsPort,
      fundingPort,
    },
    parentPort: {
      on: (_event: string, callback: typeof pushPriceTick) => {
        pushPriceTick = callback;
        listening();
      },
      postMessage: (encodedBars: Uint8Array | undefined) => published.push(encodedBars ? getRows(decodeBars(encodedBars)) : []),
    },
  }));

  jest.doMock('../../../src/strategies/example', () => ({ __esModule: true, default: jest.fn(() => strategy) }));

  jest.doMock('../../../src/backtesting/backtester/backtester', () => ({
    __esModule: true,
    default: jest.fn(() => ({
      stepCalcBacktestPerformance: (bars: Bars) => {
        backtesterPrices.push(bars.getPrices(bars.index));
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
    sendBars: async (bars: any[] | null): Promise<void> => {
      sendBars(bars && encodeBars(createBars(bars)));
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
    await worker.sendBars([createBarRow(180_000, 25)]);
    await worker.receivePriceTick(40, 360_000);
    await worker.sendBars(null);
    await worker.receivePriceTick(41, 361_000);
    expect(worker.requestedStartTimes).toEqual([180_000, 300_000, 300_000]);
    await worker.sendBars([createBarRow(300_000, 35)]);

    expect(worker.published[0]).toEqual([worker.historical]);

    expect(worker.published.slice(1).map((bars) => bars.map((b) => [b.openTime, b.prices]))).toEqual([
      [[60_000, createPrices(11)]],
      [[60_000, { open: 11, high: 16, low: 11, close: 16 }]],
      [],
      [[60_000, { open: 11, high: 16, low: 8, close: 8 }]],
      [[60_000, { open: 11, high: 16, low: 8, close: 12 }]],
      [[120_000, createPrices(20)]],
      [[120_000, { open: 20, high: 21, low: 20, close: 21 }]],
      [[120_000, { open: 20, high: 24, low: 20, close: 24 }]],
      [
        [180_000, createPrices(25)],
        [240_000, createPrices(30)],
      ],
      [],
      [
        [300_000, createPrices(35)],
        [360_000, createPrices(41)],
      ],
    ]);

    const expectedPrices = [10, 11, 16, 8, 12, 20, 21, 24, 25, 30, 35, 41].map(createPrices);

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
    await worker.sendBars([createBarRow(120_000, 12)]);

    expect(worker.requestedFundingTimeRanges).toEqual([
      { startTime: 60_000, endTime: 119_999 },
      { startTime: 60_000, endTime: 119_999 },
    ]);
    expect(worker.requestedStartTimes).toEqual([120_000]);
    expect(worker.strategyPrices.map((prices) => prices.close)).toEqual([10, 11, 12, 15]);

    expect(worker.published.slice(1).map((bars) => bars.map((b) => [b.openTime, b.fundingRate]))).toEqual([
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
