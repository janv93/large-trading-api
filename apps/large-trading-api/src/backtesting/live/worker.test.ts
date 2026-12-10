import { describe, expect, it, jest } from '@jest/globals';
import { Bar, BarPrices, Exchange, LiveLatestPrice, Timeframe, clone } from '@shared';

describe('live worker', () => {
  it('answers every price with its changed bars, sends the active bar with its observed prices and requests missing bars until they arrive', async () => {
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
    let sendBars!: (bars: Bar[] | null) => void;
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
      workerData: { bars: [historical], strategyConfig: {}, strategyModulePath, commission: 0, barsPort },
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
      now.mockReturnValue(360_000);
      pushPrice({ price: 40, time: 360_000 });
      sendBars(null);
      await settle();
      now.mockReturnValue(361_000);
      pushPrice({ price: 41, time: 361_000 });
      expect(requestedStartTimes).toEqual([180_000, 300_000, 300_000]);
      sendBars([createBar(300_000, 35)]);
      await settle();

      expect(published[0]).toEqual([historical]);

      const prices = (open: number, high: number, low: number, close: number): BarPrices => ({ open, high, low, close });

      expect(published.slice(1).map((bars) => bars.map((bar) => [bar.times.open, bar.prices]))).toEqual([
        [[60_000, prices(11, 11, 11, 11)]],
        [[60_000, prices(11, 16, 11, 16)]],
        [],
        [[60_000, prices(11, 16, 8, 8)]],
        [[60_000, prices(11, 16, 8, 12)]],
        [[120_000, prices(20, 20, 20, 20)]],
        [[120_000, prices(20, 21, 20, 21)]],
        [[120_000, prices(20, 24, 20, 24)]],
        [
          [180_000, prices(25, 25, 25, 25)],
          [240_000, prices(30, 30, 30, 30)],
        ],
        [],
        [
          [300_000, prices(35, 35, 35, 35)],
          [360_000, prices(41, 41, 41, 41)],
        ],
      ]);

      const expectedPrices = [10, 11, 16, 8, 12, 20, 21, 24, 25, 30, 35, 41].map((value) => prices(value, value, value, value));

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
