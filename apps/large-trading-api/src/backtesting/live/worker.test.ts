import { describe, expect, it, jest } from '@jest/globals';
import { Bar, BarPrices, Exchange, LiveLatestPrice, Timeframe, clone } from '@shared';

describe('live worker', () => {
  it('answers every price with its changed bars, requests missing bars and finalizes observed OHLC', async () => {
    const createBar = (openTime: number, price: number): Bar => ({
      symbol: 'BTCUSDT',
      exchange: Exchange.Binance,
      timeframe: Timeframe._1Minute,
      times: { open: openTime },
      prices: { open: price, high: price, low: price, close: price },
      volume: 100,
      backtest: { signals: [] },
    });

    const historical: Bar = createBar(0, 10);

    const published: Bar[][] = [];
    const strategyPrices: BarPrices[] = [];
    const backtesterPrices: BarPrices[] = [];

    const strategy = {
      stepSetSignals: jest.fn((bars: Bar[]) => {
        strategyPrices.push(clone(bars.at(-1)!.prices));
      }),
    };

    const requestedStartTimes: number[] = [];
    let pushPrice!: (message: LiveLatestPrice) => void;
    let sendBars!: (bars: Bar[]) => void;
    let listening!: () => void;

    const isListening = new Promise<void>((resolve) => {
      listening = resolve;
    });

    const now = jest.spyOn(Date, 'now').mockReturnValue(60_000);
    const strategyModulePath: string = require.resolve('../../strategies/example');
    const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

    const barsPort = {
      once: (_event: string, callback: typeof sendBars) => {
        sendBars = callback;
      },
      postMessage: (startTime: number) => requestedStartTimes.push(startTime),
    };

    jest.doMock('worker_threads', () => ({
      workerData: { bars: [historical], strategyConfig: {}, strategyModulePath, timeframeMs: 60_000, commission: 0, barsPort },
      parentPort: {
        on: (_event: string, callback: typeof pushPrice) => {
          pushPrice = callback;
          listening();
        },
        postMessage: (message: Bar[]) => published.push(clone(message)),
      },
    }));

    jest.doMock('../../strategies/example', () => ({ __esModule: true, default: jest.fn(() => strategy) }));

    jest.doMock('../backtester/backtester', () => ({
      __esModule: true,
      default: jest.fn(() => ({
        stepCalcBacktestPerformance: (bars: Bar[]) => {
          backtesterPrices.push(clone(bars.at(-1)!.prices));
        },
      })),
    }));

    try {
      jest.isolateModules(() => {
        require('./worker');
      });

      await isListening;

      const observations: LiveLatestPrice[] = [
        { price: 11, time: 60_000 },
        { price: 16, time: 70_000 },
        { price: 16, time: 75_000 },
        { price: 8, time: 80_000 },
        { price: 12, time: 90_000 },
        { price: 20, time: 120_000 },
      ];

      for (const observation of observations) {
        now.mockReturnValue(observation.time);
        pushPrice(observation);
        await settle();
      }

      pushPrice({ price: 21, time: 120_000 });
      await settle();
      pushPrice({ price: 24, time: 120_000 });
      await settle();
      now.mockReturnValue(240_000);
      pushPrice({ price: 30, time: 240_000 });
      expect(requestedStartTimes).toEqual([180_000]);
      sendBars([createBar(180_000, 25)]);
      await settle();

      expect(published[0]).toEqual([historical]);

      expect(published.slice(1).map((bars) => bars.map((bar) => bar.prices.close))).toEqual([
        [11],
        [16],
        [],
        [8],
        [12],
        [12, 20],
        [21],
        [24],
        [24, 25, 30],
      ]);

      expect(published[6][0].times).toEqual({ open: 60_000 });
      expect(published[6][0].prices).toEqual({ open: 11, high: 16, low: 8, close: 12 });
      expect(published[6][1].times.open).toBe(120_000);
      expect(published[9].map((bar) => bar.times.open)).toEqual([120_000, 180_000, 240_000]);
      expect(published[9][0].prices).toEqual({ open: 20, high: 24, low: 20, close: 24 });

      const expectedPrices = [10, 11, 16, 8, 12, 20, 21, 24, 25, 30].map((value) => ({
        open: value,
        high: value,
        low: value,
        close: value,
      }));

      expect(strategyPrices).toEqual(expectedPrices);
      expect(backtesterPrices).toEqual(expectedPrices);
    } finally {
      now.mockRestore();
      jest.dontMock('worker_threads');
      jest.dontMock('../../strategies/example');
      jest.dontMock('../backtester/backtester');
    }
  });
});
