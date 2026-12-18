import { beforeEach, describe, expect, it } from '@jest/globals';
import { BacktestData, Bar, Exchange, Signal, Timeframe } from '@shared';
import { BacktesterPosition, BacktesterState } from '@interfaces';
import Backtester from './backtester';

describe('Backtester', () => {
  let backtester: Backtester;

  beforeEach(() => {
    backtester = new Backtester();
  });

  const runStep = (bars: Bar[], commission: number): BacktesterState => {
    const state: BacktesterState = {};
    const window: Bar[] = [];

    for (let i = 0; i < bars.length; i++) {
      window.push(bars[i]);
      backtester.stepCalcBacktestPerformance(window, state, commission);
    }

    return state;
  };

  it('should calculate profit correctly without commission', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const basePrices = { open: 1, high: 0, low: 1, close: 0 };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 200 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Sell, price: 200, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 300 },
        backtest: {
          signals: [
            { signal: Signal.ExitAll, price: 300 },
            { signal: Signal.Buy, price: 300, size: 1 },
          ],
        },
      },
      {
        // 4
        ...baseBar,
        prices: { ...basePrices, close: 450 },
        backtest: {
          signals: [
            { signal: Signal.ExitAll, price: 450 },
            { signal: Signal.Sell, price: 450, size: 1 },
          ],
        },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 900 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 900 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 10 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Sell, price: 200, size: 10 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 100 }] },
      },
      {
        // 9
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 2 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Buy, price: 200, size: 2 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 400 },
        backtest: { signals: [] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 400 },
        backtest: { signals: [{ signal: Signal.Sell, price: 400, size: 2 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 200 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [] },
      },
    ];

    runStep(bars, 0);
    const backtests: BacktestData[] = bars.map((k) => k.backtest);

    expect(backtests[0].profitWithCosts).toBe(0);
    expect(backtests[1].profitWithCosts).toBe(1);
    expect(backtests[2].profitWithCosts).toBe(1);
    expect(backtests[3].profitWithCosts).toBe(0.5);
    expect(backtests[4].profitWithCosts).toBe(1);
    expect(backtests[5].profitWithCosts).toBe(0);
    // with amount + signalPrice
    expect(backtests[6].profitWithCosts).toBe(0);
    expect(backtests[7].profitWithCosts).toBe(10);
    expect(backtests[8].profitWithCosts).toBe(5);
    // multiple positions at once
    expect(backtests[9].profitWithCosts).toBe(5);
    expect(backtests[10].profitWithCosts).toBe(7);
    expect(backtests[11].profitWithCosts).toBe(13);
    expect(backtests[12].profitWithCosts).toBe(13);
    expect(backtests[13].profitWithCosts).toBe(8);
    expect(backtests[14].profitWithCosts).toBe(8);
  });

  it('should calculate profit correctly with commission', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const basePrices = { open: 1, high: 0, low: 1 };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 200, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Sell, price: 200, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 300 },
        backtest: {
          signals: [
            { signal: Signal.ExitAll, price: 300 },
            { signal: Signal.Buy, price: 300, size: 1 },
          ],
        },
      },
      {
        // 4
        ...baseBar,
        prices: { ...basePrices, close: 450 },
        backtest: {
          signals: [
            { signal: Signal.ExitAll, price: 450 },
            { signal: Signal.Sell, price: 450, size: 1 },
          ],
        },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 900 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 900 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 10 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Sell, price: 200, size: 10 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 100 }] },
      },
      {
        // 9
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 2 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Buy, price: 200, size: 2 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 400 },
        backtest: { signals: [] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 400 },
        backtest: { signals: [{ signal: Signal.Sell, price: 400, size: 2 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 200 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [] },
      },
    ];

    runStep(bars, 0.001);
    const backtests: BacktestData[] = bars.map((k) => k.backtest);

    expect(backtests[0].profitWithCosts).toBeCloseTo(-0.001);
    expect(backtests[1].profitWithCosts).toBeCloseTo(0.997);
    expect(backtests[2].profitWithCosts).toBeCloseTo(0.996);
    expect(backtests[3].profitWithCosts).toBeCloseTo(0.4935);
    expect(backtests[4].profitWithCosts).toBeCloseTo(0.991);
    expect(backtests[5].profitWithCosts).toBeCloseTo(-0.011);
    // with amount + signalPrice
    expect(backtests[6].profitWithCosts).toBeCloseTo(-0.021);
    expect(backtests[7].profitWithCosts).toBeCloseTo(9.969);
    expect(backtests[8].profitWithCosts).toBeCloseTo(4.954);
    // multiple positions at once
    expect(backtests[9].profitWithCosts).toBeCloseTo(4.952);
    expect(backtests[10].profitWithCosts).toBeCloseTo(6.95);
    expect(backtests[11].profitWithCosts).toBeCloseTo(12.95);
    expect(backtests[12].profitWithCosts).toBeCloseTo(12.948);
    expect(backtests[13].profitWithCosts).toBeCloseTo(7.941);
    expect(backtests[14].profitWithCosts).toBeCloseTo(7.941);

    const profitsWithoutCosts: number[] = [0, 1, 1, 0.5, 1, 0, 0, 10, 5, 5, 7, 13, 13, 8, 8];

    backtests.forEach((backtest: BacktestData, index: number) => {
      expect(backtest.profitWithoutCosts).toBeCloseTo(profitsWithoutCosts[index]);
    });
  });

  it('should calculate profit correctly in case of liquidation', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const basePrices = { open: 0 };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { ...basePrices, close: 100, high: 120, low: 80 },
        backtest: { signals: [{ signal: Signal.Sell, price: 100, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 150, high: 150, low: 80 },
        backtest: { signals: [] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 150, high: 200, low: 120 },
        backtest: { signals: [] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 300, high: 400, low: 250 },
        backtest: { signals: [{ signal: Signal.Buy, price: 300, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 50, high: 100, low: 0 },
        backtest: { signals: [] },
      },
    ];

    runStep(bars, 0);
    const backtests: BacktestData[] = bars.map((k) => k.backtest);

    expect(backtests[0].profitWithCosts).toBe(0);
    expect(backtests[1].profitWithCosts).toBe(-0.5);
    expect(backtests[2].profitWithCosts).toBe(-1);
    expect(backtests[3].profitWithCosts).toBe(-1);
    expect(backtests[4].profitWithCosts).toBe(-2);
  });

  it('should calculate profit correctly in case of shrinking short position', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const basePrices = { open: 0, high: 0, low: 0 };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Sell, price: 100, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 120 },
        backtest: { signals: [] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 140 },
        backtest: { signals: [] },
      },
    ];

    runStep(bars, 0);
    const backtests: BacktestData[] = bars.map((k) => k.backtest);

    expect(backtests[0].profitWithCosts).toBe(0);
    expect(backtests[1].profitWithCosts).toBe(-0.2);
    expect(backtests[2].profitWithCosts).toBe(-0.4);
  });

  describe('should calculate profit correctly in case of tp/sl', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it('long sl', () => {
      const barsBuySl: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 110, high: 100, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 110, close: 100, high: 100, low: 89 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 80, high: 100, low: 80 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsBuySl, 0);
      const backtestsBuySl: BacktestData[] = barsBuySl.map((k) => k.backtest);

      expect(backtestsBuySl[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsBuySl[1].profitWithCosts).toBeCloseTo(0.1);
      expect(backtestsBuySl[2].profitWithCosts).toBeCloseTo(-0.1);
      expect(backtestsBuySl[2].signals[0].signal).toBe(Signal.StopLoss);
      expect(backtestsBuySl[3].profitWithCosts).toBeCloseTo(-0.1);
    });

    it('long tp', () => {
      const barsBuyTp: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 110, high: 100, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 110, close: 130, high: 130, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 130, close: 150, high: 150, low: 100 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsBuyTp, 0);
      const backtestsBuyTp: BacktestData[] = barsBuyTp.map((k) => k.backtest);

      expect(backtestsBuyTp[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsBuyTp[1].profitWithCosts).toBeCloseTo(0.1);
      expect(backtestsBuyTp[2].profitWithCosts).toBeCloseTo(0.2);
      expect(backtestsBuyTp[2].signals[0].signal).toBe(Signal.TakeProfit);
      expect(backtestsBuyTp[3].profitWithCosts).toBeCloseTo(0.2);
    });

    it('short sl', () => {
      const barsSellSl: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 110, high: 110, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 110, close: 130, high: 130, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 130, close: 140, high: 140, low: 100 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsSellSl, 0);
      const backtestsSellSl: BacktestData[] = barsSellSl.map((k) => k.backtest);

      expect(backtestsSellSl[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsSellSl[1].profitWithCosts).toBeCloseTo(-0.1);
      expect(backtestsSellSl[2].profitWithCosts).toBeCloseTo(-0.1);
      expect(backtestsSellSl[2].signals[0].signal).toBe(Signal.StopLoss);
      expect(backtestsSellSl[3].profitWithCosts).toBeCloseTo(-0.1);
    });

    it('short tp', () => {
      const barsSellTp: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 90, high: 100, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 90, close: 70, high: 100, low: 70 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 70, close: 60, high: 100, low: 60 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsSellTp, 0);
      const backtestsSellTp: BacktestData[] = barsSellTp.map((k) => k.backtest);

      expect(backtestsSellTp[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsSellTp[1].profitWithCosts).toBeCloseTo(0.1);
      expect(backtestsSellTp[2].profitWithCosts).toBeCloseTo(0.2);
      expect(backtestsSellTp[2].signals[0].signal).toBe(Signal.TakeProfit);
      expect(backtestsSellTp[3].profitWithCosts).toBeCloseTo(0.2);
    });
  });

  describe('should calculate profit correctly with trailing stop loss', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it('long', () => {
      const barsLongTsl: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 100 },
          backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1 } } }] },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 120, high: 120, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 120, close: 150, high: 150, low: 120 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 150, close: 130, high: 140, low: 130 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsLongTsl, 0);
      const backtestsLongTsl: BacktestData[] = barsLongTsl.map((k) => k.backtest);

      expect(backtestsLongTsl[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsLongTsl[1].profitWithCosts).toBeCloseTo(0.2);
      expect(backtestsLongTsl[2].profitWithCosts).toBeCloseTo(0.5);
      expect(backtestsLongTsl[3].profitWithCosts).toBeCloseTo(0.35); // Stopped out at 135
      expect(backtestsLongTsl[3].signals[0].signal).toBe(Signal.StopLoss);
    });

    it('short', () => {
      const barsShortTsl: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 100 },
          backtest: { signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1 } } }] },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 90, high: 90, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 90, close: 80, high: 80, low: 80 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 80, close: 115, high: 115, low: 80 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsShortTsl, 0);
      const backtestsShortTsl: BacktestData[] = barsShortTsl.map((k) => k.backtest);

      expect(backtestsShortTsl[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsShortTsl[1].profitWithCosts).toBeCloseTo(0.1);
      expect(backtestsShortTsl[2].profitWithCosts).toBeCloseTo(0.2);
      expect(backtestsShortTsl[3].profitWithCosts).toBeCloseTo(0.12);
      expect(backtestsShortTsl[3].signals[0].signal).toBe(Signal.StopLoss);
    });
  });

  describe('should calculate profit correctly with trailing stop loss and percentOfProfit', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it('long triggered by percentOfProfit', () => {
      // long triggered by percentOfProfit
      const barsLongTslWithPercentOfProfit: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1, percentOfProfit: 0.5 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 150, high: 150, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 150, close: 200, high: 200, low: 150 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 200, close: 160, high: 200, low: 140 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsLongTslWithPercentOfProfit, 0);
      const backtestsLongTslPercentOfProfit: BacktestData[] = barsLongTslWithPercentOfProfit.map((k) => k.backtest);

      expect(backtestsLongTslPercentOfProfit[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsLongTslPercentOfProfit[1].profitWithCosts).toBeCloseTo(0.5);
      expect(backtestsLongTslPercentOfProfit[2].profitWithCosts).toBeCloseTo(1);
      expect(backtestsLongTslPercentOfProfit[3].profitWithCosts).toBeCloseTo(0.5); // Stopped out at 150 (locked in 50% of profit)
      expect(backtestsLongTslPercentOfProfit[3].signals[0].signal).toBe(Signal.StopLoss);
    });

    it('short triggered by percentOfProfit', () => {
      // short triggered by percentOfProfit
      const barsShortTslWithPercentOfProfit: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1, percentOfProfit: 0.5 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 85, high: 100, low: 85 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 85, close: 50, high: 85, low: 50 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 50, close: 70, high: 75, low: 50 }, // 75 is exactly half the profit, so stop loss is not triggered yet
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 70, close: 76, high: 80, low: 70 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsShortTslWithPercentOfProfit, 0);
      const backtestsShortTslPercentOfProfit: BacktestData[] = barsShortTslWithPercentOfProfit.map((k) => k.backtest);

      expect(backtestsShortTslPercentOfProfit[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsShortTslPercentOfProfit[1].profitWithCosts).toBeCloseTo(0.15);
      expect(backtestsShortTslPercentOfProfit[2].profitWithCosts).toBeCloseTo(0.5);
      expect(backtestsShortTslPercentOfProfit[3].profitWithCosts).toBeCloseTo(0.3);
      expect(backtestsShortTslPercentOfProfit[4].profitWithCosts).toBeCloseTo(0.25);
      expect(backtestsShortTslPercentOfProfit[4].signals[0].signal).toBe(Signal.StopLoss);
    });

    it('short triggered by percentOfProfit other than 0.5', () => {
      const barsShortTslWithPercentOfProfit: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.05, percentOfProfit: 0.8 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 50, high: 100, low: 50 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 50, close: 62, high: 65, low: 50 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsShortTslWithPercentOfProfit, 0);
      const backtestsShortTslPercentOfProfit: BacktestData[] = barsShortTslWithPercentOfProfit.map((k) => k.backtest);

      expect(backtestsShortTslPercentOfProfit[1].profitWithCosts).toBeCloseTo(0.5);
      expect(backtestsShortTslPercentOfProfit[2].profitWithCosts).toBeCloseTo(0.4);
      expect(backtestsShortTslPercentOfProfit[2].signals[0].signal).toBe(Signal.StopLoss);
    });

    it('long triggered by stop loss', () => {
      // long triggered by stopLoss
      const barsLongTslStopLossTriggersFirst: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.01, percentOfProfit: 0.5 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 101, high: 101, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 101, close: 100, high: 100, low: 99 },
          backtest: { signals: [] },
        },
      ];

      runStep(barsLongTslStopLossTriggersFirst, 0);
      const backtestsLongStopLossTriggersFirst: BacktestData[] = barsLongTslStopLossTriggersFirst.map((k) => k.backtest);

      expect(backtestsLongStopLossTriggersFirst[0].profitWithCosts).toBeCloseTo(0);
      expect(backtestsLongStopLossTriggersFirst[1].profitWithCosts).toBeCloseTo(0.01);
      expect(backtestsLongStopLossTriggersFirst[2].profitWithCosts).toBeCloseTo(-0.0001);
      expect(backtestsLongStopLossTriggersFirst[2].signals[0].signal).toBe(Signal.StopLoss);
    });
  });

  describe('should scale tp/sl by volatility when asVolatilityFactor is true', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    // bars 0–1 establish ATR=20 on price=100 → volatility=0.2 at end of bar 1.
    // The Buy signal on bar 2 uses tp/sl factors of 1, so effective tp=0.2 and sl=0.2,
    // giving tpPrice=120 and slPrice=80.

    it('long tp triggered', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 90 },
          backtest: { signals: [] },
        },
        {
          // true range=20, volatility=20/100=0.2 at end of this bar
          ...baseBar,
          prices: { open: 100, close: 100, high: 110, low: 90 },
          backtest: { signals: [] },
        },
        {
          // Buy: effective tp=1*0.2→tpPrice=120, sl=1*0.2→slPrice=80; no trigger this bar
          ...baseBar,
          prices: { open: 100, close: 100, high: 105, low: 95 },
          backtest: {
            signals: [
              {
                signal: Signal.Buy,
                price: 100,
                size: 1,
                positionExitTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
              },
            ],
          },
        },
        {
          // high=125 > tpPrice(120) → take profit triggers
          ...baseBar,
          prices: { open: 100, close: 125, high: 125, low: 95 },
          backtest: { signals: [] },
        },
      ];

      runStep(bars, 0);
      const backtests: BacktestData[] = bars.map((k) => k.backtest);

      expect(backtests[2].profitWithCosts).toBeCloseTo(0);
      expect(backtests[3].profitWithCosts).toBeCloseTo(0.2);
      expect(backtests[3].signals[0].signal).toBe(Signal.TakeProfit);
    });

    it('long sl triggered', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 100, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 110, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { open: 100, close: 100, high: 105, low: 95 },
          backtest: {
            signals: [
              {
                signal: Signal.Buy,
                price: 100,
                size: 1,
                positionExitTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
              },
            ],
          },
        },
        {
          // low=75 < slPrice(80) → stop loss triggers
          ...baseBar,
          prices: { open: 100, close: 75, high: 90, low: 75 },
          backtest: { signals: [] },
        },
      ];

      runStep(bars, 0);
      const backtests: BacktestData[] = bars.map((k) => k.backtest);

      expect(backtests[2].profitWithCosts).toBeCloseTo(0);
      expect(backtests[3].profitWithCosts).toBeCloseTo(-0.2);
      expect(backtests[3].signals[0].signal).toBe(Signal.StopLoss);
    });
  });

  describe('should calculate profit correctly when a bar opens beyond the stop loss or take profit', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it.each([
      {
        name: 'long sl',
        signal: Signal.Buy,
        prices: { open: 80, high: 85, low: 75, close: 82 },
        exitSignal: Signal.StopLoss,
        profit: -0.2,
      },
      {
        name: 'long tp',
        signal: Signal.Buy,
        prices: { open: 130, high: 135, low: 125, close: 132 },
        exitSignal: Signal.TakeProfit,
        profit: 0.3,
      },
      {
        name: 'short sl',
        signal: Signal.Sell,
        prices: { open: 120, high: 125, low: 115, close: 118 },
        exitSignal: Signal.StopLoss,
        profit: -0.2,
      },
      {
        name: 'short tp',
        signal: Signal.Sell,
        prices: { open: 70, high: 75, low: 65, close: 68 },
        exitSignal: Signal.TakeProfit,
        profit: 0.3,
      },
    ])('$name exits at the open', ({ signal, prices, exitSignal, profit }) => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: { signals: [{ signal, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }] },
        },
        { ...baseBar, prices, backtest: { signals: [] } },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals).toEqual([
        { signal: exitSignal, price: prices.open, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      ]);
      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(profit);
    });

    it('long sl exits at the open after the previous bar closed exactly at the stop loss price', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        { ...baseBar, prices: { open: 100, high: 100, low: 90, close: 90 }, backtest: { signals: [] } },
        { ...baseBar, prices: { open: 80, high: 82, low: 78, close: 81 }, backtest: { signals: [] } },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals).toEqual([]);
      expect(bars[2].backtest.signals[0].price).toBe(80);
      expect(bars[2].backtest.profitWithCosts).toBeCloseTo(-0.2);
    });

    it('long sl exits at the open instead of an exit signal above the open', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { open: 80, high: 86, low: 78, close: 85 },
          backtest: { signals: [{ signal: Signal.Exit, price: 85, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] }] },
        },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals[1]).toEqual({
        signal: Signal.StopLoss,
        price: 80,
        entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }],
      });

      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(-0.2);
    });

    it('long tp exits at the open although the bar reaches the stop loss afterwards', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        { ...baseBar, prices: { open: 125, high: 126, low: 85, close: 88 }, backtest: { signals: [] } },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals).toEqual([
        { signal: Signal.TakeProfit, price: 125, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      ]);
      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(0.25);
    });

    it('short sl is a liquidation without exit fee when the bar opens beyond the liquidation price', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        { ...baseBar, prices: { open: 250, high: 260, low: 240, close: 255 }, backtest: { signals: [] } },
      ];

      runStep(bars, 0.001);

      expect(bars[1].backtest.signals).toEqual([
        { signal: Signal.Liquidation, price: 200, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      ]);
      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(-1.001);
    });
  });

  describe('should calculate profit correctly when a bar closes beyond the stop loss or liquidation price', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it('long trailing sl raised beyond the close exits in the same bar at the stop loss price', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1 } } }] },
        },
        { ...baseBar, prices: { open: 100, high: 150, low: 100, close: 130 }, backtest: { signals: [] } },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals[0].signal).toBe(Signal.StopLoss);
      expect(bars[1].backtest.signals[0].price).toBeCloseTo(135);
      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(0.35);
      expect(bars[1].backtest.activePositionSize).toBe(0);
    });

    it('long sl of a position whose entry bar closes beyond it exits in that bar at the stop loss price', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 80, close: 85 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
      ];

      runStep(bars, 0);

      expect(bars[0].backtest.signals[1]).toEqual({
        signal: Signal.StopLoss,
        price: 90,
        entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }],
      });

      expect(bars[0].backtest.profitWithCosts).toBeCloseTo(-0.1);
      expect(bars[0].backtest.activePositionSize).toBe(0);
    });

    it('short whose entry bar closes beyond the liquidation price is liquidated in that bar', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 260, low: 100, close: 250 },
          backtest: { signals: [{ signal: Signal.Sell, price: 100, size: 1 }] },
        },
      ];

      runStep(bars, 0);

      expect(bars[0].backtest.signals[1]).toEqual({
        signal: Signal.Liquidation,
        price: 200,
        entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }],
      });

      expect(bars[0].backtest.profitWithCosts).toBeCloseTo(-1);
      expect(bars[0].backtest.activePositionSize).toBe(0);
    });

    it('long whose entry bar reaches the stop loss but closes before it stays active and is valued at the close', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 105, low: 85, close: 95 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
      ];

      runStep(bars, 0);

      expect(bars[0].backtest.signals).toHaveLength(1);
      expect(bars[0].backtest.profitWithCosts).toBeCloseTo(-0.05);
      expect(bars[0].backtest.activePositionSize).toBeCloseTo(0.95);
    });
  });

  describe('should exit a short at the stop loss or the liquidation price, whichever the price reaches first', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it.each([
      { name: 'beyond the liquidation price is never reached', stopLoss: 1.2, exitSignal: Signal.Liquidation, price: 200, profit: -3 },
      { name: 'before the liquidation price exits first', stopLoss: 0.1, exitSignal: Signal.StopLoss, price: 110, profit: -0.3 },
    ])('a stop loss $name within a bar that reaches both', ({ stopLoss, exitSignal, price, profit }) => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 3, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss } } }],
          },
        },
        { ...baseBar, prices: { open: 105, high: 230, low: 100, close: 210 }, backtest: { signals: [] } },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals).toHaveLength(1);
      expect(bars[1].backtest.signals[0].signal).toBe(exitSignal);
      expect(bars[1].backtest.signals[0].price).toBeCloseTo(price);
      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(profit);
    });

    it('a stop loss beyond the liquidation price is never reached when the entry bar closes beyond both', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 240, low: 100, close: 230 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 3, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 1.2 } } }],
          },
        },
      ];

      runStep(bars, 0);

      expect(bars[0].backtest.signals[1].signal).toBe(Signal.Liquidation);
      expect(bars[0].backtest.signals[1].price).toBeCloseTo(200);
      expect(bars[0].backtest.profitWithCosts).toBeCloseTo(-3);
    });
  });

  describe('should pick between an exit signal and a triggered exit in the same bar', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    it.each([
      {
        name: 'long sl wins over an exit signal priced beyond the stop loss',
        signal: Signal.Buy,
        positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
        prices: { open: 98, high: 99, low: 80, close: 85 },
        exitSignalPrice: 85,
        exit: { signal: Signal.StopLoss, price: 90 },
        profit: -0.1,
      },
      {
        name: 'short liquidation wins over an exit signal priced beyond the liquidation price',
        signal: Signal.Sell,
        positionExitTrigger: undefined,
        prices: { open: 150, high: 260, low: 150, close: 250 },
        exitSignalPrice: 250,
        exit: { signal: Signal.Liquidation, price: 200 },
        profit: -1,
      },
      {
        name: 'an exit signal priced before the take profit wins over a long tp',
        signal: Signal.Buy,
        positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
        prices: { open: 105, high: 125, low: 104, close: 110 },
        exitSignalPrice: 110,
        exit: { signal: Signal.Exit, price: 110 },
        profit: 0.1,
      },
      {
        name: 'long tp wins over an exit signal priced beyond the take profit',
        signal: Signal.Buy,
        positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
        prices: { open: 105, high: 130, low: 104, close: 125 },
        exitSignalPrice: 125,
        exit: { signal: Signal.TakeProfit, price: 120 },
        profit: 0.2,
      },
    ])('$name', ({ signal, positionExitTrigger, prices, exitSignalPrice, exit, profit }) => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { open: 100, high: 100, low: 100, close: 100 },
          backtest: { signals: [{ signal, price: 100, size: 1, positionExitTrigger }] },
        },
        {
          ...baseBar,
          prices,
          backtest: {
            signals: [{ signal: Signal.Exit, price: exitSignalPrice, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] }],
          },
        },
      ];

      runStep(bars, 0);

      expect(bars[1].backtest.signals.at(-1)).toMatchObject(exit);
      expect(bars[1].backtest.profitWithCosts).toBeCloseTo(profit);
    });
  });

  it('enters no position for entry signals with size 0 and keeps them in place', () => {
    const bar: Bar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      prices: { open: 100, high: 100, low: 100, close: 100 },
      volume: 0,
      fundingRate: 0,
      backtest: {
        signals: [
          { signal: Signal.Buy, price: 100, size: 0 },
          { signal: Signal.Sell, price: 100, size: 0 },
        ],
      },
    };

    const state: BacktesterState = runStep([bar], 0);

    expect(bar.backtest.signals).toHaveLength(2);
    expect(state.positions).toEqual([]);
  });

  it('exits the referenced position when an entry signal with size 0 comes before it in the same bar', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { open: 100, high: 100, low: 100, close: 100 },
        backtest: {
          signals: [
            { signal: Signal.Buy, price: 100, size: 0 },
            { signal: Signal.Buy, price: 100, size: 10 },
          ],
        },
      },
      {
        ...baseBar,
        prices: { open: 105, high: 105, low: 105, close: 105 },
        backtest: { signals: [{ signal: Signal.Exit, price: 105, entrySignalReferences: [{ barIndex: 0, signalIndex: 1 }] }] },
      },
      {
        ...baseBar,
        prices: { open: 120, high: 120, low: 120, close: 120 },
        backtest: { signals: [] },
      },
    ];

    runStep(bars, 0);

    expect(bars[2].backtest.profitWithCosts).toBeCloseTo(0.5);
  });

  it.each(
    [Signal.Buy, Signal.Sell].flatMap((signal: Signal) => [-10, NaN, Infinity, undefined].map((size?: number) => ({ signal, size }))),
  )('throws for a $signal signal with size $size', ({ signal, size }) => {
    const bar: Bar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      prices: { open: 100, high: 100, low: 100, close: 100 },
      volume: 0,
      fundingRate: 0,
      backtest: { signals: [{ signal, price: 100, size }] },
    };

    expect(() => runStep([bar], 0)).toThrow(
      `${signal} signal has size ${size}, but an entry needs a positive finite size, or 0 for no trade`,
    );
  });

  it('should exit only the targeted position when using Signal.Exit', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const basePrices = { open: 1, high: 0, low: 1 };

    const bars: Bar[] = [
      {
        // 0: enter position A
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1 }] },
      },
      {
        // 1: enter position B
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Buy, price: 200, size: 1 }] },
      },
      {
        // 2: exit only position A (targeting barIndex:0, signalIndex:0) — position B stays active
        ...baseBar,
        prices: { ...basePrices, close: 300 },
        backtest: { signals: [{ signal: Signal.Exit, price: 300, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] }] },
      },
      {
        // 3: exit remaining position B
        ...baseBar,
        prices: { ...basePrices, close: 400 },
        backtest: { signals: [{ signal: Signal.ExitAll, price: 400 }] },
      },
    ];

    const state: BacktesterState = runStep(bars, 0);
    const backtests: BacktestData[] = bars.map((k) => k.backtest);

    expect(backtests[0].profitWithCosts).toBe(0); // A just entered
    expect(backtests[1].profitWithCosts).toBe(1); // A unrealised: 100→200 (+100%)
    expect(backtests[2].profitWithCosts).toBe(2.5); // A exited (200→300, +100%) + B unrealised (200→300, +50%)
    expect(backtests[2].activePositionSize).toBeCloseTo(1.5); // only B remains active (size = 1 * (1 + 0.5))
    expect(backtests[3].profitWithCosts).toBe(3); // B exited (300→400, +50%)
    expect(backtests[3].activePositionSize).toBe(0);
    expect(state.positions!.map((position) => position.exitSignalReference)).toEqual([{ barIndex: 3, signalIndex: 0 }]);
  });

  it('keeps one position per entry reference while repeatedly evaluating the same bar', () => {
    const bar: Bar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      prices: { open: 100, high: 100, low: 100, close: 100 },
      volume: 0,
      fundingRate: 0,
      backtest: {
        signals: [
          {
            signal: Signal.Buy,
            price: 100,
            size: 1,
            positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
          },
        ],
      },
    };

    const state: BacktesterState = {};

    backtester.stepCalcBacktestPerformance([bar], state, 0.01);
    bar.prices = { open: 110, high: 110, low: 110, close: 110 };
    backtester.stepCalcBacktestPerformance([bar], state, 0.01);

    expect(state.positions).toHaveLength(1);
    expect(state.positions![0].exited).toBe(false);
    expect(bar.backtest.profitWithCosts).toBeCloseTo(0.09);

    bar.prices = { open: 89, high: 89, low: 89, close: 89 };
    backtester.stepCalcBacktestPerformance([bar], state, 0.01);
    bar.prices = { open: 100, high: 100, low: 100, close: 100 };
    backtester.stepCalcBacktestPerformance([bar], state, 0.01);

    expect(state.positions).toHaveLength(1);
    expect(state.positions![0].exited).toBe(true);
    expect(state.positions![0].exitSignalReference).toEqual({ barIndex: 0, signalIndex: 1 });
    expect(bar.backtest.activePositionSize).toBe(0);
  });

  it('replaces ExitAll with one exit of all active positions before entering replacement positions', () => {
    const first: Bar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      prices: { open: 100, high: 100, low: 100, close: 100 },
      volume: 0,
      fundingRate: 0,
      backtest: {
        signals: [
          { signal: Signal.Buy, price: 100, size: 1 },
          { signal: Signal.Buy, price: 100, size: 1 },
        ],
      },
    };
    const second: Bar = {
      ...first,
      times: { open: 1 },
      prices: { open: 110, high: 110, low: 110, close: 110 },
      backtest: {
        signals: [
          { signal: Signal.ExitAll, price: 110 },
          { signal: Signal.Buy, price: 110, size: 1 },
        ],
      },
    };

    const state: BacktesterState = {};

    backtester.stepCalcBacktestPerformance([first], state, 0);
    backtester.stepCalcBacktestPerformance([first, second], state, 0);
    second.prices = { open: 120, high: 120, low: 120, close: 120 };
    backtester.stepCalcBacktestPerformance([first, second], state, 0);

    expect(second.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Exit, Signal.Buy]);
    expect(second.backtest.signals[0].entrySignalReferences).toEqual([
      { barIndex: 0, signalIndex: 0 },
      { barIndex: 0, signalIndex: 1 },
    ]);
    const activePositions: BacktesterPosition[] = state.positions!.filter((position) => !position.exited);
    expect(activePositions).toHaveLength(1);
    expect(activePositions[0].entrySignalReference).toEqual({ barIndex: 1, signalIndex: 1 });
  });

  it('charges the funding of a bar in the next bar to the positions active at its start on their value at its open', () => {
    const baseBar = { symbol: 'BTCUSDT', timeframe: Timeframe._1Hour, exchange: Exchange.Binance, volume: 0, fundingRate: 0 };

    const bars: Bar[] = [
      {
        ...baseBar,
        times: { open: 0 },
        prices: { open: 100, high: 100, low: 100, close: 100 },
        backtest: {
          signals: [
            { signal: Signal.Buy, price: 100, size: 2 },
            { signal: Signal.Sell, price: 100, size: 1 },
          ],
        },
      },
      {
        ...baseBar,
        times: { open: 1 },
        fundingRate: 0.01,
        prices: { open: 110, high: 110, low: 110, close: 110 },
        backtest: {
          signals: [
            { signal: Signal.Exit, price: 110, entrySignalReferences: [{ barIndex: 0, signalIndex: 1 }] },
            { signal: Signal.Buy, price: 110, size: 1 },
          ],
        },
      },
      {
        ...baseBar,
        times: { open: 2 },
        fundingRate: 0.001,
        prices: { open: 120, high: 120, low: 120, close: 120 },
        backtest: { signals: [] },
      },
      {
        ...baseBar,
        times: { open: 3 },
        fundingRate: 0.1,
        prices: { open: 130, high: 130, low: 130, close: 130 },
        backtest: { signals: [] },
      },
    ];

    runStep(bars, 0);
    const fundingPaid: number[] = bars.map((bar: Bar) => bar.backtest.profitWithoutCosts! - bar.backtest.profitWithCosts!);
    const fundingOfSecondBar: number = 0.01 * 2 * 1.1 - 0.01 * 1 * 1.1;

    expect(fundingPaid[0]).toBe(0);
    expect(fundingPaid[1]).toBe(0);
    expect(fundingPaid[2]).toBeCloseTo(fundingOfSecondBar, 10);
    expect(fundingPaid[3]).toBeCloseTo(fundingOfSecondBar + 0.001 * 2 * 1.2 + 0.001 * 1 * (120 / 110), 10);
  });

  it('charges the funding of a bar that ran tick by tick once in the next bar to the positions active at its start', () => {
    const baseBar = { symbol: 'BTCUSDT', timeframe: Timeframe._1Hour, exchange: Exchange.Binance, volume: 0, fundingRate: 0 };

    const first: Bar = {
      ...baseBar,
      times: { open: 0 },
      prices: { open: 100, high: 100, low: 100, close: 100 },
      backtest: {
        signals: [
          { signal: Signal.Buy, price: 100, size: 1 },
          { signal: Signal.Buy, price: 100, size: 2 },
        ],
      },
    };

    const second: Bar = {
      ...baseBar,
      times: { open: 1 },
      prices: { open: 110, high: 110, low: 110, close: 110 },
      backtest: { signals: [] },
    };

    const third: Bar = {
      ...baseBar,
      times: { open: 2 },
      prices: { open: 107, high: 107, low: 107, close: 107 },
      backtest: { signals: [] },
    };

    const state: BacktesterState = {};

    backtester.stepCalcBacktestPerformance([first], state, 0);
    backtester.stepCalcBacktestPerformance([first, second], state, 0);
    second.prices = { open: 105, high: 105, low: 105, close: 105 };

    second.backtest.signals.push(
      { signal: Signal.Exit, price: 105, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      { signal: Signal.Buy, price: 105, size: 1 },
    );

    backtester.stepCalcBacktestPerformance([first, second], state, 0);
    second.prices = { open: 106, high: 106, low: 106, close: 106 };
    backtester.stepCalcBacktestPerformance([first, second], state, 0);
    second.prices = { open: 110, high: 110, low: 105, close: 106 };
    second.fundingRate = 0.01;
    backtester.stepCalcBacktestPerformance([first, second, third], state, 0);
    third.prices = { open: 108, high: 108, low: 108, close: 108 };
    backtester.stepCalcBacktestPerformance([first, second, third], state, 0);

    expect(second.backtest.profitWithoutCosts! - second.backtest.profitWithCosts!).toBe(0);
    expect(third.backtest.profitWithoutCosts! - third.backtest.profitWithCosts!).toBeCloseTo(0.01 * 3 * 1.1, 10);
  });
});
