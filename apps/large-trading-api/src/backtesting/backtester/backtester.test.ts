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

    const basePrices = { open: 0, high: 0, low: 1, close: 0 };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.CloseAll, price: 200 }] },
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
            { signal: Signal.CloseAll, price: 300 },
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
            { signal: Signal.CloseAll, price: 450 },
            { signal: Signal.Sell, price: 450, size: 1 },
          ],
        },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 900 },
        backtest: { signals: [{ signal: Signal.CloseAll, price: 900 }] },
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
        backtest: { signals: [{ signal: Signal.CloseAll, price: 100 }] },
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
        backtest: { signals: [{ signal: Signal.CloseAll, price: 200 }] },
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

    const basePrices = { open: 0, high: 0, low: 1 };

    const bars: Bar[] = [
      {
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1 }] },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.CloseAll, price: 200, size: 1 }] },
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
            { signal: Signal.CloseAll, price: 300 },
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
            { signal: Signal.CloseAll, price: 450 },
            { signal: Signal.Sell, price: 450, size: 1 },
          ],
        },
      },
      {
        ...baseBar,
        prices: { ...basePrices, close: 900 },
        backtest: { signals: [{ signal: Signal.CloseAll, price: 900 }] },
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
        backtest: { signals: [{ signal: Signal.CloseAll, price: 100 }] },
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
        backtest: { signals: [{ signal: Signal.CloseAll, price: 200 }] },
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

    const basePrices = { open: 0 };

    it('long sl', () => {
      const barsBuySl: Bar[] = [
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionCloseTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 110, high: 100, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 100, low: 89 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 80, high: 100, low: 80 },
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
          prices: { ...basePrices, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionCloseTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 110, high: 100, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 130, high: 130, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 150, high: 150, low: 100 },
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
          prices: { ...basePrices, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionCloseTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 110, high: 110, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 130, high: 130, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 140, high: 140, low: 100 },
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
          prices: { ...basePrices, close: 100, high: 0, low: 0 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionCloseTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 90, high: 100, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 70, high: 100, low: 70 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 60, high: 100, low: 60 },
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

    const basePrices = { open: 0 };

    it('long', () => {
      const barsLongTsl: Bar[] = [
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 100, low: 100 },
          backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1, positionCloseTrigger: { tSl: { stopLoss: 0.1 } } }] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 120, high: 120, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 150, high: 150, low: 120 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 130, high: 140, low: 130 },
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
          prices: { ...basePrices, close: 100, high: 100, low: 100 },
          backtest: { signals: [{ signal: Signal.Sell, price: 100, size: 1, positionCloseTrigger: { tSl: { stopLoss: 0.1 } } }] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 90, high: 90, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 80, high: 80, low: 80 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 115, high: 115, low: 80 },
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

    const basePrices = { open: 0 };

    it('long triggered by percentOfProfit', () => {
      // long triggered by percentOfProfit
      const barsLongTslWithPercentOfProfit: Bar[] = [
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionCloseTrigger: { tSl: { stopLoss: 0.1, percentOfProfit: 0.5 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 150, high: 150, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 200, high: 200, low: 150 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 160, high: 200, low: 140 },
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
          prices: { ...basePrices, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionCloseTrigger: { tSl: { stopLoss: 0.1, percentOfProfit: 0.5 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 85, high: 100, low: 85 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 50, high: 85, low: 50 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 70, high: 75, low: 50 }, // 75 is exactly half the profit, so stop loss is not triggered yet
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 76, high: 80, low: 70 },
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
          prices: { ...basePrices, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Sell, price: 100, size: 1, positionCloseTrigger: { tSl: { stopLoss: 0.05, percentOfProfit: 0.8 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 50, high: 100, low: 50 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 62, high: 65, low: 50 },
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
          prices: { ...basePrices, close: 100, high: 100, low: 100 },
          backtest: {
            signals: [{ signal: Signal.Buy, price: 100, size: 1, positionCloseTrigger: { tSl: { stopLoss: 0.01, percentOfProfit: 0.5 } } }],
          },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 101, high: 101, low: 100 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 100, low: 99 },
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

    const basePrices = { open: 0 };

    // bars 0–1 establish ATR=20 on price=100 → volatility=0.2 at end of bar 1.
    // The Buy signal on bar 2 uses tp/sl factors of 1, so effective tp=0.2 and sl=0.2,
    // giving tpPrice=120 and slPrice=80.

    it('long tp triggered', () => {
      const bars: Bar[] = [
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 100, low: 90 },
          backtest: { signals: [] },
        },
        {
          // true range=20, volatility=20/100=0.2 at end of this bar
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 110, low: 90 },
          backtest: { signals: [] },
        },
        {
          // Buy: effective tp=1*0.2→tpPrice=120, sl=1*0.2→slPrice=80; no trigger this bar
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 105, low: 95 },
          backtest: {
            signals: [
              {
                signal: Signal.Buy,
                price: 100,
                size: 1,
                positionCloseTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
              },
            ],
          },
        },
        {
          // high=125 > tpPrice(120) → take profit triggers
          ...baseBar,
          prices: { ...basePrices, close: 125, high: 125, low: 95 },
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
          prices: { ...basePrices, close: 100, high: 100, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 110, low: 90 },
          backtest: { signals: [] },
        },
        {
          ...baseBar,
          prices: { ...basePrices, close: 100, high: 105, low: 95 },
          backtest: {
            signals: [
              {
                signal: Signal.Buy,
                price: 100,
                size: 1,
                positionCloseTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
              },
            ],
          },
        },
        {
          // low=75 < slPrice(80) → stop loss triggers
          ...baseBar,
          prices: { ...basePrices, close: 75, high: 90, low: 75 },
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

  it('should close only the targeted position when using Signal.Close', () => {
    const baseBar = {
      symbol: 'BTCUSDT',
      timeframe: Timeframe._1Day,
      exchange: Exchange.Binance,
      times: { open: 0 },
      volume: 0,
      fundingRate: 0,
    };

    const basePrices = { open: 0, high: 0, low: 1 };

    const bars: Bar[] = [
      {
        // 0: open position A
        ...baseBar,
        prices: { ...basePrices, close: 100 },
        backtest: { signals: [{ signal: Signal.Buy, price: 100, size: 1 }] },
      },
      {
        // 1: open position B
        ...baseBar,
        prices: { ...basePrices, close: 200 },
        backtest: { signals: [{ signal: Signal.Buy, price: 200, size: 1 }] },
      },
      {
        // 2: close only position A (targeting barIndex:0, signalIndex:0) — position B stays open
        ...baseBar,
        prices: { ...basePrices, close: 300 },
        backtest: { signals: [{ signal: Signal.Close, price: 300, openSignalReferences: [{ barIndex: 0, signalIndex: 0 }] }] },
      },
      {
        // 3: close remaining position B
        ...baseBar,
        prices: { ...basePrices, close: 400 },
        backtest: { signals: [{ signal: Signal.CloseAll, price: 400 }] },
      },
    ];

    const state: BacktesterState = runStep(bars, 0);
    const backtests: BacktestData[] = bars.map((k) => k.backtest);

    expect(backtests[0].profitWithCosts).toBe(0); // A just opened
    expect(backtests[1].profitWithCosts).toBe(1); // A unrealised: 100→200 (+100%)
    expect(backtests[2].profitWithCosts).toBe(2.5); // A closed (200→300, +100%) + B unrealised (200→300, +50%)
    expect(backtests[2].openPositionSize).toBeCloseTo(1.5); // only B remains open (size = 1 * (1 + 0.5))
    expect(backtests[3].profitWithCosts).toBe(3); // B closed (300→400, +50%)
    expect(backtests[3].openPositionSize).toBe(0);
    expect(state.positions!.map((position) => position.closeSignalReference)).toEqual([{ barIndex: 3, signalIndex: 0 }]);
  });

  it('keeps one position per opening reference while repeatedly evaluating the same bar', () => {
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
            positionCloseTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
          },
        ],
      },
    };

    const state: BacktesterState = {};

    backtester.stepCalcBacktestPerformance([bar], state, 0.01);
    bar.prices = { open: 110, high: 110, low: 110, close: 110 };
    backtester.stepCalcBacktestPerformance([bar], state, 0.01);

    expect(state.positions).toHaveLength(1);
    expect(state.positions![0].closed).toBe(false);
    expect(bar.backtest.profitWithCosts).toBeCloseTo(0.09);

    bar.prices = { open: 89, high: 89, low: 89, close: 89 };
    backtester.stepCalcBacktestPerformance([bar], state, 0.01);
    bar.prices = { open: 100, high: 100, low: 100, close: 100 };
    backtester.stepCalcBacktestPerformance([bar], state, 0.01);

    expect(state.positions).toHaveLength(1);
    expect(state.positions![0].closed).toBe(true);
    expect(state.positions![0].closeSignalReference).toEqual({ barIndex: 0, signalIndex: 1 });
    expect(bar.backtest.openPositionSize).toBe(0);
  });

  it('replaces CloseAll with one close of all open positions before opening replacement positions', () => {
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
          { signal: Signal.CloseAll, price: 110 },
          { signal: Signal.Buy, price: 110, size: 1 },
        ],
      },
    };

    const state: BacktesterState = {};

    backtester.stepCalcBacktestPerformance([first], state, 0);
    backtester.stepCalcBacktestPerformance([first, second], state, 0);
    second.prices = { open: 120, high: 120, low: 120, close: 120 };
    backtester.stepCalcBacktestPerformance([first, second], state, 0);

    expect(second.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Close, Signal.Buy]);
    expect(second.backtest.signals[0].openSignalReferences).toEqual([
      { barIndex: 0, signalIndex: 0 },
      { barIndex: 0, signalIndex: 1 },
    ]);
    const openPositions: BacktesterPosition[] = state.positions!.filter((position) => !position.closed);
    expect(openPositions).toHaveLength(1);
    expect(openPositions[0].openSignalReference).toEqual({ barIndex: 1, signalIndex: 1 });
  });

  it('charges the funding of a bar in the next bar to the positions open at its start on their value at its open', () => {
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
            { signal: Signal.Close, price: 110, openSignalReferences: [{ barIndex: 0, signalIndex: 1 }] },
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

  it('charges the funding of a bar that ran tick by tick once in the next bar to the positions open at its start', () => {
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
      { signal: Signal.Close, price: 105, openSignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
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
