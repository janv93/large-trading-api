import { beforeEach, describe, expect, it } from '@jest/globals';
import { BacktestSignal, Bars, Signal } from '@shared';
import { BacktesterPosition, BacktesterState } from '@interfaces';
import Backtester from '../../../src/backtesting/backtester/backtester';
import { createBars, createPrices } from '../../bar-helpers';

describe('Backtester', () => {
  let backtester: Backtester;

  beforeEach(() => {
    backtester = new Backtester();
  });

  const runStep = (bars: Bars, commission: number): BacktesterState => {
    const state: BacktesterState = {};
    bars.restart();
    while (bars.next()) backtester.stepCalcBacktestPerformance(bars, state, commission);
    return state;
  };

  const getCosts = (bars: Bars, i: number): number => bars.profitsWithoutCosts.at(i) - bars.profitsWithCosts.at(i);

  const BASE_BAR = { openTime: 0, volume: 0, fundingRate: 0 };

  const createBacktestBars = (rows: any[]): Bars => createBars(rows.map((row, i) => ({ ...row, openTime: i })));

  const createProfitTestBars = (): Bars => {
    const BASE_PRICES = { open: 1, high: 0, low: 1 };

    return createBacktestBars([
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [{ signal: Signal.Buy, price: 100, size: 1 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 200 },
        signals: [{ signal: Signal.ExitAll, price: 200 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 200 },
        signals: [{ signal: Signal.Sell, price: 200, size: 1 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 300 },
        signals: [
          { signal: Signal.ExitAll, price: 300 },
          { signal: Signal.Buy, price: 300, size: 1 },
        ],
      },
      {
        // 4
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 450 },
        signals: [
          { signal: Signal.ExitAll, price: 450 },
          { signal: Signal.Sell, price: 450, size: 1 },
        ],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 900 },
        signals: [{ signal: Signal.ExitAll, price: 900 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [{ signal: Signal.Buy, price: 100, size: 10 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 200 },
        signals: [{ signal: Signal.Sell, price: 200, size: 10 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [{ signal: Signal.ExitAll, price: 100 }],
      },
      {
        // 9
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [{ signal: Signal.Buy, price: 100, size: 2 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 200 },
        signals: [{ signal: Signal.Buy, price: 200, size: 2 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 400 },
        signals: [],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 400 },
        signals: [{ signal: Signal.Sell, price: 400, size: 2 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 200 },
        signals: [{ signal: Signal.ExitAll, price: 200 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [],
      },
    ]);
  };

  it('should calculate profit correctly without commission', () => {
    const bars: Bars = createProfitTestBars();

    runStep(bars, 0);

    expect(bars.profitsWithCosts.at(0)).toBe(0);
    expect(bars.profitsWithCosts.at(1)).toBe(1);
    expect(bars.profitsWithCosts.at(2)).toBe(1);
    expect(bars.profitsWithCosts.at(3)).toBe(0.5);
    expect(bars.profitsWithCosts.at(4)).toBe(1);
    expect(bars.profitsWithCosts.at(5)).toBe(0);
    // with amount + signalPrice
    expect(bars.profitsWithCosts.at(6)).toBe(0);
    expect(bars.profitsWithCosts.at(7)).toBe(10);
    expect(bars.profitsWithCosts.at(8)).toBe(5);
    // multiple positions at once
    expect(bars.profitsWithCosts.at(9)).toBe(5);
    expect(bars.profitsWithCosts.at(10)).toBe(7);
    expect(bars.profitsWithCosts.at(11)).toBe(13);
    expect(bars.profitsWithCosts.at(12)).toBe(13);
    expect(bars.profitsWithCosts.at(13)).toBe(8);
    expect(bars.profitsWithCosts.at(14)).toBe(8);
  });

  it('should calculate profit correctly with commission', () => {
    const bars: Bars = createProfitTestBars();

    runStep(bars, 0.001);

    expect(bars.profitsWithCosts.at(0)).toBeCloseTo(-0.001);
    expect(bars.profitsWithCosts.at(1)).toBeCloseTo(0.997);
    expect(bars.profitsWithCosts.at(2)).toBeCloseTo(0.996);
    expect(bars.profitsWithCosts.at(3)).toBeCloseTo(0.4935);
    expect(bars.profitsWithCosts.at(4)).toBeCloseTo(0.991);
    expect(bars.profitsWithCosts.at(5)).toBeCloseTo(-0.011);
    // with amount + signalPrice
    expect(bars.profitsWithCosts.at(6)).toBeCloseTo(-0.021);
    expect(bars.profitsWithCosts.at(7)).toBeCloseTo(9.969);
    expect(bars.profitsWithCosts.at(8)).toBeCloseTo(4.954);
    // multiple positions at once
    expect(bars.profitsWithCosts.at(9)).toBeCloseTo(4.952);
    expect(bars.profitsWithCosts.at(10)).toBeCloseTo(6.95);
    expect(bars.profitsWithCosts.at(11)).toBeCloseTo(12.95);
    expect(bars.profitsWithCosts.at(12)).toBeCloseTo(12.948);
    expect(bars.profitsWithCosts.at(13)).toBeCloseTo(7.941);
    expect(bars.profitsWithCosts.at(14)).toBeCloseTo(7.941);

    const PROFITS_WITHOUT_COSTS: number[] = [0, 1, 1, 0.5, 1, 0, 0, 10, 5, 5, 7, 13, 13, 8, 8];

    PROFITS_WITHOUT_COSTS.forEach((profitWithoutCosts: number, i: number) => {
      expect(bars.profitsWithoutCosts.at(i)).toBeCloseTo(profitWithoutCosts);
    });
  });

  it('should calculate profit correctly in case of liquidation', () => {
    const BASE_PRICES = { open: 0 };

    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100, high: 120, low: 80 },
        signals: [{ signal: Signal.Sell, price: 100, size: 1 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 150, high: 150, low: 80 },
        signals: [],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 150, high: 200, low: 120 },
        signals: [],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 300, high: 400, low: 250 },
        signals: [{ signal: Signal.Buy, price: 300, size: 1 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 50, high: 100, low: 0 },
        signals: [],
      },
    ]);

    runStep(bars, 0);

    expect(bars.profitsWithCosts.at(0)).toBe(0);
    expect(bars.profitsWithCosts.at(1)).toBe(-0.5);
    expect(bars.profitsWithCosts.at(2)).toBe(-1);
    expect(bars.profitsWithCosts.at(3)).toBe(-1);
    expect(bars.profitsWithCosts.at(4)).toBe(-2);
  });

  it('grows the size of a short with its profit and shrinks it with its loss, next to a long', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Sell, price: 100, size: 10 },
          { signal: Signal.Buy, price: 100, size: 1 },
        ],
      },
      { ...BASE_BAR, prices: createPrices(80) },
      { ...BASE_BAR, prices: createPrices(150) },
    ]);

    runStep(bars, 0);

    expect(bars.activePositionSizes.at(0)).toBeCloseTo(-10 + 1);
    expect(bars.activePositionSizes.at(1)).toBeCloseTo(-12 + 0.8);
    expect(bars.activePositionSizes.at(2)).toBeCloseTo(-5 + 1.5);
  });

  it('charges no exit fee for a liquidation', () => {
    const bars: Bars = createBacktestBars([
      { ...BASE_BAR, prices: createPrices(100), signals: [{ signal: Signal.Sell, price: 100, size: 10 }] },
      { ...BASE_BAR, prices: { open: 100, high: 210, low: 100, close: 150 } },
    ]);

    runStep(bars, 0.01);

    expect(bars.getSignals(1)).toMatchObject([{ signal: Signal.Liquidation, price: 200 }]);
    expect(bars.profitsWithoutCosts.at(1)).toBeCloseTo(-10);
    expect(getCosts(bars, 1)).toBeCloseTo(0.1);
  });

  it('should calculate profit correctly in case of shrinking short position', () => {
    const BASE_PRICES = { open: 0, high: 0, low: 0 };

    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [{ signal: Signal.Sell, price: 100, size: 1 }],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 120 },
        signals: [],
      },
      {
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 140 },
        signals: [],
      },
    ]);

    runStep(bars, 0);

    expect(bars.profitsWithCosts.at(0)).toBe(0);
    expect(bars.profitsWithCosts.at(1)).toBeCloseTo(-0.2);
    expect(bars.profitsWithCosts.at(2)).toBeCloseTo(-0.4);
  });

  describe('should calculate profit correctly in case of tp/sl', () => {
    it('long sl', () => {
      const barsBuySl: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 110, high: 100, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 110, close: 100, high: 100, low: 89 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 80, high: 100, low: 80 },
          signals: [],
        },
      ]);

      runStep(barsBuySl, 0);

      expect(barsBuySl.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsBuySl.profitsWithCosts.at(1)).toBeCloseTo(0.1);
      expect(barsBuySl.profitsWithCosts.at(2)).toBeCloseTo(-0.1);
      expect(barsBuySl.getSignals(2)[0].signal).toBe(Signal.StopLoss);
      expect(barsBuySl.profitsWithCosts.at(3)).toBeCloseTo(-0.1);
    });

    it('long tp', () => {
      const barsBuyTp: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 110, high: 100, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 110, close: 130, high: 130, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 130, close: 150, high: 150, low: 100 },
          signals: [],
        },
      ]);

      runStep(barsBuyTp, 0);

      expect(barsBuyTp.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsBuyTp.profitsWithCosts.at(1)).toBeCloseTo(0.1);
      expect(barsBuyTp.profitsWithCosts.at(2)).toBeCloseTo(0.2);
      expect(barsBuyTp.getSignals(2)[0].signal).toBe(Signal.TakeProfit);
      expect(barsBuyTp.profitsWithCosts.at(3)).toBeCloseTo(0.2);
    });

    it('short sl', () => {
      const barsSellSl: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 110, high: 110, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 110, close: 130, high: 130, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 130, close: 140, high: 140, low: 100 },
          signals: [],
        },
      ]);

      runStep(barsSellSl, 0);

      expect(barsSellSl.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsSellSl.profitsWithCosts.at(1)).toBeCloseTo(-0.1);
      expect(barsSellSl.profitsWithCosts.at(2)).toBeCloseTo(-0.1);
      expect(barsSellSl.getSignals(2)[0].signal).toBe(Signal.StopLoss);
      expect(barsSellSl.profitsWithCosts.at(3)).toBeCloseTo(-0.1);
    });

    it('short tp', () => {
      const barsSellTp: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 0, low: 0 },
          signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 90, high: 100, low: 90 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 90, close: 70, high: 100, low: 70 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 70, close: 60, high: 100, low: 60 },
          signals: [],
        },
      ]);

      runStep(barsSellTp, 0);

      expect(barsSellTp.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsSellTp.profitsWithCosts.at(1)).toBeCloseTo(0.1);
      expect(barsSellTp.profitsWithCosts.at(2)).toBeCloseTo(0.2);
      expect(barsSellTp.getSignals(2)[0].signal).toBe(Signal.TakeProfit);
      expect(barsSellTp.profitsWithCosts.at(3)).toBeCloseTo(0.2);
    });
  });

  describe('should calculate profit correctly with trailing stop loss', () => {
    it('long', () => {
      const barsLongTsl: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 120, high: 120, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 120, close: 150, high: 150, low: 120 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 150, close: 130, high: 140, low: 130 },
          signals: [],
        },
      ]);

      runStep(barsLongTsl, 0);

      expect(barsLongTsl.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsLongTsl.profitsWithCosts.at(1)).toBeCloseTo(0.2);
      expect(barsLongTsl.profitsWithCosts.at(2)).toBeCloseTo(0.5);
      expect(barsLongTsl.profitsWithCosts.at(3)).toBeCloseTo(0.35); // Stopped out at 135
      expect(barsLongTsl.getSignals(3)[0].signal).toBe(Signal.StopLoss);
    });

    it('short', () => {
      const barsShortTsl: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 90, high: 90, low: 90 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 90, close: 80, high: 80, low: 80 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 80, close: 115, high: 115, low: 80 },
          signals: [],
        },
      ]);

      runStep(barsShortTsl, 0);

      expect(barsShortTsl.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsShortTsl.profitsWithCosts.at(1)).toBeCloseTo(0.1);
      expect(barsShortTsl.profitsWithCosts.at(2)).toBeCloseTo(0.2);
      expect(barsShortTsl.profitsWithCosts.at(3)).toBeCloseTo(0.12);
      expect(barsShortTsl.getSignals(3)[0].signal).toBe(Signal.StopLoss);
    });
  });

  describe('should calculate profit correctly with trailing stop loss and percentOfProfit', () => {
    it('long triggered by percentOfProfit', () => {
      // long triggered by percentOfProfit
      const barsLongTslWithPercentOfProfit: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1, percentOfProfit: 0.5 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 150, high: 150, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 150, close: 200, high: 200, low: 150 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 200, close: 160, high: 200, low: 140 },
          signals: [],
        },
      ]);

      runStep(barsLongTslWithPercentOfProfit, 0);

      expect(barsLongTslWithPercentOfProfit.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsLongTslWithPercentOfProfit.profitsWithCosts.at(1)).toBeCloseTo(0.5);
      expect(barsLongTslWithPercentOfProfit.profitsWithCosts.at(2)).toBeCloseTo(1);
      expect(barsLongTslWithPercentOfProfit.profitsWithCosts.at(3)).toBeCloseTo(0.5); // Stopped out at 150 (locked in 50% of profit)
      expect(barsLongTslWithPercentOfProfit.getSignals(3)[0].signal).toBe(Signal.StopLoss);
    });

    it('short triggered by percentOfProfit', () => {
      // short triggered by percentOfProfit
      const barsShortTslWithPercentOfProfit: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1, percentOfProfit: 0.5 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 85, high: 100, low: 85 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 85, close: 50, high: 85, low: 50 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 50, close: 70, high: 75, low: 50 }, // 75 is exactly half the profit, so stop loss is not triggered yet
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 70, close: 76, high: 80, low: 70 },
          signals: [],
        },
      ]);

      runStep(barsShortTslWithPercentOfProfit, 0);

      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(1)).toBeCloseTo(0.15);
      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(2)).toBeCloseTo(0.5);
      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(3)).toBeCloseTo(0.3);
      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(4)).toBeCloseTo(0.25);
      expect(barsShortTslWithPercentOfProfit.getSignals(4)[0].signal).toBe(Signal.StopLoss);
    });

    it('short triggered by percentOfProfit other than 0.5', () => {
      const barsShortTslWithPercentOfProfit: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.05, percentOfProfit: 0.8 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 50, high: 100, low: 50 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 50, close: 62, high: 65, low: 50 },
          signals: [],
        },
      ]);

      runStep(barsShortTslWithPercentOfProfit, 0);

      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(1)).toBeCloseTo(0.5);
      expect(barsShortTslWithPercentOfProfit.profitsWithCosts.at(2)).toBeCloseTo(0.4);
      expect(barsShortTslWithPercentOfProfit.getSignals(2)[0].signal).toBe(Signal.StopLoss);
    });

    it('long triggered by stop loss', () => {
      // long triggered by stopLoss
      const barsLongTslStopLossTriggersFirst: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.01, percentOfProfit: 0.5 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 101, high: 101, low: 100 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 101, close: 100, high: 100, low: 99 },
          signals: [],
        },
      ]);

      runStep(barsLongTslStopLossTriggersFirst, 0);

      expect(barsLongTslStopLossTriggersFirst.profitsWithCosts.at(0)).toBeCloseTo(0);
      expect(barsLongTslStopLossTriggersFirst.profitsWithCosts.at(1)).toBeCloseTo(0.01);
      expect(barsLongTslStopLossTriggersFirst.profitsWithCosts.at(2)).toBeCloseTo(-0.0001);
      expect(barsLongTslStopLossTriggersFirst.getSignals(2)[0].signal).toBe(Signal.StopLoss);
    });
  });

  describe('should scale tp/sl by volatility when asVolatilityFactor is true', () => {
    // bars 0–1 establish ATR=20 on price=100 → volatility=0.2 at end of bar 1.
    // The Buy signal on bar 2 uses tp/sl factors of 1, so effective tp=0.2 and sl=0.2,
    // giving tpPrice=120 and slPrice=80.

    it('long tp triggered', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 100, low: 90 },
          signals: [],
        },
        {
          // true range=20, volatility=20/100=0.2 at end of this bar
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 110, low: 90 },
          signals: [],
        },
        {
          // Buy: effective tp=1*0.2→tpPrice=120, sl=1*0.2→slPrice=80; no trigger this bar
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 105, low: 95 },
          signals: [
            {
              signal: Signal.Buy,
              price: 100,
              size: 1,
              positionExitTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
            },
          ],
        },
        {
          // high=125 > tpPrice(120) → take profit triggers
          ...BASE_BAR,
          prices: { open: 100, close: 125, high: 125, low: 95 },
          signals: [],
        },
      ]);

      runStep(bars, 0);

      expect(bars.profitsWithCosts.at(2)).toBeCloseTo(0);
      expect(bars.profitsWithCosts.at(3)).toBeCloseTo(0.2);
      expect(bars.getSignals(3)[0].signal).toBe(Signal.TakeProfit);
    });

    it('long sl triggered', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 100, low: 90 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 110, low: 90 },
          signals: [],
        },
        {
          ...BASE_BAR,
          prices: { open: 100, close: 100, high: 105, low: 95 },
          signals: [
            {
              signal: Signal.Buy,
              price: 100,
              size: 1,
              positionExitTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
            },
          ],
        },
        {
          // low=75 < slPrice(80) → stop loss triggers
          ...BASE_BAR,
          prices: { open: 100, close: 75, high: 90, low: 75 },
          signals: [],
        },
      ]);

      runStep(bars, 0);

      expect(bars.profitsWithCosts.at(2)).toBeCloseTo(0);
      expect(bars.profitsWithCosts.at(3)).toBeCloseTo(-0.2);
      expect(bars.getSignals(3)[0].signal).toBe(Signal.StopLoss);
    });
  });

  describe('should calculate profit correctly when a bar opens beyond the stop loss or take profit', () => {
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
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        { ...BASE_BAR, prices, signals: [] },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1)).toEqual([
        { signal: exitSignal, price: prices.open, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      ]);
      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(profit);
    });

    it('long sl exits at the open after the previous bar closed exactly at the stop loss price', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        { ...BASE_BAR, prices: { open: 100, high: 100, low: 90, close: 90 }, signals: [] },
        { ...BASE_BAR, prices: { open: 80, high: 82, low: 78, close: 81 }, signals: [] },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1)).toEqual([]);
      expect(bars.getSignals(2)[0].price).toBe(80);
      expect(bars.profitsWithCosts.at(2)).toBeCloseTo(-0.2);
    });

    it('long sl exits at the open instead of an exit signal above the open', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        {
          ...BASE_BAR,
          prices: { open: 80, high: 86, low: 78, close: 85 },
          signals: [{ signal: Signal.Exit, price: 85, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] }],
        },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1)[1]).toEqual({
        signal: Signal.StopLoss,
        price: 80,
        entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }],
      });

      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(-0.2);
    });

    it('long tp exits at the open although the bar reaches the stop loss afterwards', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        { ...BASE_BAR, prices: { open: 125, high: 126, low: 85, close: 88 }, signals: [] },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1)).toEqual([
        { signal: Signal.TakeProfit, price: 125, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      ]);
      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(0.25);
    });

    it('short sl is a liquidation without exit fee when the bar opens beyond the liquidation price', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Sell, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
        { ...BASE_BAR, prices: { open: 250, high: 260, low: 240, close: 255 }, signals: [] },
      ]);

      runStep(bars, 0.001);

      expect(bars.getSignals(1)).toEqual([
        { signal: Signal.Liquidation, price: 200, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] },
      ]);
      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(-1.001);
    });
  });

  describe('should calculate profit correctly when a bar closes beyond the stop loss or liquidation price', () => {
    it('long trailing sl raised beyond the close exits in the same bar at the stop loss price', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tSl: { stopLoss: 0.1 } } }],
        },
        { ...BASE_BAR, prices: { open: 100, high: 150, low: 100, close: 130 }, signals: [] },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1)[0].signal).toBe(Signal.StopLoss);
      expect(bars.getSignals(1)[0].price).toBeCloseTo(135);
      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(0.35);
      expect(bars.activePositionSizes.at(1)).toBe(0);
    });

    it('long sl of a position whose entry bar closes beyond it exits in that bar at the stop loss price', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, high: 100, low: 80, close: 85 },
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(0)[1]).toEqual({
        signal: Signal.StopLoss,
        price: 90,
        entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }],
      });

      expect(bars.profitsWithCosts.at(0)).toBeCloseTo(-0.1);
      expect(bars.activePositionSizes.at(0)).toBe(0);
    });

    it('short whose entry bar closes beyond the liquidation price is liquidated in that bar', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, high: 260, low: 100, close: 250 },
          signals: [{ signal: Signal.Sell, price: 100, size: 1 }],
        },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(0)[1]).toEqual({
        signal: Signal.Liquidation,
        price: 200,
        entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }],
      });

      expect(bars.profitsWithCosts.at(0)).toBeCloseTo(-1);
      expect(bars.activePositionSizes.at(0)).toBe(0);
    });

    it('long whose entry bar reaches the stop loss but closes before it stays active and is valued at the close', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, high: 105, low: 85, close: 95 },
          signals: [{ signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } } }],
        },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(0)).toHaveLength(1);
      expect(bars.profitsWithCosts.at(0)).toBeCloseTo(-0.05);
      expect(bars.activePositionSizes.at(0)).toBeCloseTo(0.95);
    });
  });

  describe('should exit a short at the stop loss or the liquidation price, whichever the price reaches first', () => {
    it.each([
      { name: 'beyond the liquidation price is never reached', stopLoss: 1.2, exitSignal: Signal.Liquidation, price: 200, profit: -3 },
      { name: 'before the liquidation price exits first', stopLoss: 0.1, exitSignal: Signal.StopLoss, price: 110, profit: -0.3 },
    ])('a stop loss $name within a bar that reaches both', ({ stopLoss, exitSignal, price, profit }) => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal: Signal.Sell, price: 100, size: 3, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss } } }],
        },
        { ...BASE_BAR, prices: { open: 105, high: 230, low: 100, close: 210 }, signals: [] },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1)).toHaveLength(1);
      expect(bars.getSignals(1)[0].signal).toBe(exitSignal);
      expect(bars.getSignals(1)[0].price).toBeCloseTo(price);
      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(profit);
    });

    it('a stop loss beyond the liquidation price is never reached when the entry bar closes beyond both', () => {
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: { open: 100, high: 240, low: 100, close: 230 },
          signals: [{ signal: Signal.Sell, price: 100, size: 3, positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 1.2 } } }],
        },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(0)[1].signal).toBe(Signal.Liquidation);
      expect(bars.getSignals(0)[1].price).toBeCloseTo(200);
      expect(bars.profitsWithCosts.at(0)).toBeCloseTo(-3);
    });
  });

  describe('should pick between an exit signal and a triggered exit in the same bar', () => {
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
      const bars: Bars = createBacktestBars([
        {
          ...BASE_BAR,
          prices: createPrices(100),
          signals: [{ signal, price: 100, size: 1, positionExitTrigger }],
        },
        {
          ...BASE_BAR,
          prices,
          signals: [{ signal: Signal.Exit, price: exitSignalPrice, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] }],
        },
      ]);

      runStep(bars, 0);

      expect(bars.getSignals(1).at(-1)).toMatchObject(exit);
      expect(bars.profitsWithCosts.at(1)).toBeCloseTo(profit);
    });
  });

  it('enters no position for entry signals with size 0 and keeps them in place', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Buy, price: 100, size: 0 },
          { signal: Signal.Sell, price: 100, size: 0 },
        ],
      },
    ]);

    const state: BacktesterState = runStep(bars, 0);

    expect(bars.getSignals(0)).toHaveLength(2);
    expect(state.positions).toEqual([]);
  });

  it('exits the referenced position when an entry signal with size 0 comes before it in the same bar', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Buy, price: 100, size: 0 },
          { signal: Signal.Buy, price: 100, size: 10 },
        ],
      },
      {
        ...BASE_BAR,
        prices: createPrices(105),
        signals: [{ signal: Signal.Exit, price: 105, entrySignalReferences: [{ barIndex: 0, signalIndex: 1 }] }],
      },
      {
        ...BASE_BAR,
        prices: createPrices(120),
        signals: [],
      },
    ]);

    runStep(bars, 0);

    expect(bars.profitsWithCosts.at(2)).toBeCloseTo(0.5);
  });

  it.each(
    [Signal.Buy, Signal.Sell].flatMap((signal: Signal) => [-10, NaN, Infinity, undefined].map((size?: number) => ({ signal, size }))),
  )('throws for a $signal signal with size $size', ({ signal, size }) => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [{ signal, price: 100, size }],
      },
    ]);

    expect(() => runStep(bars, 0)).toThrow(
      `${signal} signal has size ${size}, but an entry needs a positive finite size, or 0 for no trade`,
    );
  });

  it.each([
    [Signal.Buy, NaN],
    [Signal.Sell, 0],
    [Signal.ExitAll, Infinity],
  ])('throws on a %s signal with price %s', (signal, price) => {
    const bars: Bars = createBacktestBars([{ ...BASE_BAR, prices: createPrices(100), signals: [{ signal, price, size: 1 }] }]);

    expect(() => runStep(bars, 0)).toThrow(`${signal} signal has price ${price}, but it needs a positive finite price`);
  });

  it('should exit only the targeted position when using Signal.Exit', () => {
    const BASE_PRICES = { open: 1, high: 0, low: 1 };

    const bars: Bars = createBacktestBars([
      {
        // 0: enter position A
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 100 },
        signals: [{ signal: Signal.Buy, price: 100, size: 1 }],
      },
      {
        // 1: enter position B
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 200 },
        signals: [{ signal: Signal.Buy, price: 200, size: 1 }],
      },
      {
        // 2: exit only position A (targeting barIndex:0, signalIndex:0) — position B stays active
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 300 },
        signals: [{ signal: Signal.Exit, price: 300, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] }],
      },
      {
        // 3: exit remaining position B
        ...BASE_BAR,
        prices: { ...BASE_PRICES, close: 400 },
        signals: [{ signal: Signal.ExitAll, price: 400 }],
      },
    ]);

    const state: BacktesterState = runStep(bars, 0);

    expect(bars.profitsWithCosts.at(0)).toBe(0); // A just entered
    expect(bars.profitsWithCosts.at(1)).toBe(1); // A unrealised: 100→200 (+100%)
    expect(bars.profitsWithCosts.at(2)).toBe(2.5); // A exited (200→300, +100%) + B unrealised (200→300, +50%)
    expect(bars.activePositionSizes.at(2)).toBeCloseTo(1.5); // only B remains active (size = 1 * (1 + 0.5))
    expect(bars.profitsWithCosts.at(3)).toBe(3); // B exited (300→400, +50%)
    expect(bars.activePositionSizes.at(3)).toBe(0);
    expect(state.positions!.map((p) => p.exitSignalReference)).toEqual([{ barIndex: 3, signalIndex: 0 }]);
  });

  it('exits each position only on the bar that reaches its own exit price', () => {
    const createEntry = (signal: Signal, stopLoss: number): BacktestSignal => {
      return { signal, price: 100, size: 1, positionExitTrigger: { tpSl: { takeProfit: 0.5, stopLoss } } };
    };

    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [createEntry(Signal.Buy, 0.1), createEntry(Signal.Buy, 0.2), createEntry(Signal.Sell, 0.1), createEntry(Signal.Sell, 0.2)],
      },
      { ...BASE_BAR, prices: { open: 100, high: 105, low: 85, close: 100 } },
      { ...BASE_BAR, prices: { open: 100, high: 115, low: 95, close: 100 } },
      { ...BASE_BAR, prices: { open: 100, high: 105, low: 75, close: 100 } },
      { ...BASE_BAR, prices: { open: 100, high: 125, low: 95, close: 100 } },
    ]);

    runStep(bars, 0);

    expect([1, 2, 3, 4].map((i) => bars.getSignals(i).map((s) => s.entrySignalReferences![0].signalIndex))).toEqual([[0], [2], [1], [3]]);
    expect(bars.profitsWithCosts.at(4)).toBeCloseTo(-0.6);
    expect(bars.activePositionSizes.at(4)).toBe(0);
  });

  it('keeps one position per entry reference while repeatedly evaluating the same bar', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          {
            signal: Signal.Buy,
            price: 100,
            size: 1,
            positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
          },
        ],
      },
    ]);

    const state: BacktesterState = {};

    backtester.stepCalcBacktestPerformance(bars, state, 0.01);
    bars.setPrices(0, createPrices(110));
    backtester.stepCalcBacktestPerformance(bars, state, 0.01);

    expect(state.positions).toHaveLength(1);
    expect(state.positions![0].exited).toBe(false);
    expect(bars.profitsWithCosts.at(0)).toBeCloseTo(0.09);

    bars.setPrices(0, createPrices(89));
    backtester.stepCalcBacktestPerformance(bars, state, 0.01);
    bars.setPrices(0, createPrices(100));
    backtester.stepCalcBacktestPerformance(bars, state, 0.01);

    expect(state.positions).toHaveLength(1);
    expect(state.positions![0].exited).toBe(true);
    expect(state.positions![0].exitSignalReference).toEqual({ barIndex: 0, signalIndex: 1 });
    expect(bars.activePositionSizes.at(0)).toBe(0);
  });

  it('replaces ExitAll with one exit of all active positions before entering replacement positions', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Buy, price: 100, size: 1 },
          { signal: Signal.Buy, price: 100, size: 1 },
        ],
      },
    ]);

    const state: BacktesterState = {};
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.add(1, createPrices(110), 0);
    bars.addSignal({ signal: Signal.ExitAll, price: 110 });
    bars.addSignal({ signal: Signal.Buy, price: 110, size: 1 });
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.setPrices(1, createPrices(120));
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    expect(bars.getSignals(1).map((s) => s.signal)).toEqual([Signal.Exit, Signal.Buy]);
    expect(bars.getSignals(1)[0].entrySignalReferences).toEqual([
      { barIndex: 0, signalIndex: 0 },
      { barIndex: 0, signalIndex: 1 },
    ]);

    const activePositions: BacktesterPosition[] = state.positions!.filter((p) => !p.exited);
    expect(activePositions.map((p) => p.entrySignalReference)).toEqual([{ barIndex: 1, signalIndex: 1 }]);
  });

  it('leaves out a position that already exited in the same bar when it replaces ExitAll', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Buy, price: 100, size: 1, positionExitTrigger: { tpSl: { stopLoss: 0.1 } } },
          { signal: Signal.Buy, price: 100, size: 1 },
        ],
      },
    ]);

    const state: BacktesterState = {};
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.add(1, createPrices(80), 0);
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.setPrices(1, createPrices(95));
    bars.addSignal({ signal: Signal.ExitAll, price: 95 });
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    expect(bars.getSignals(1).map((s) => s.signal)).toEqual([Signal.StopLoss, Signal.Exit]);
    expect(bars.getSignals(1)[1].entrySignalReferences).toEqual([{ barIndex: 0, signalIndex: 1 }]);
  });

  it('accepts its own exit at price 0 when it calculates the bar again', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [{ signal: Signal.Buy, price: 100, size: 1 }],
      },
      {
        ...BASE_BAR,
        prices: { open: 100, high: 100, low: 0, close: 50 },
      },
    ]);

    const state: BacktesterState = runStep(bars, 0);
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    expect(bars.getSignals(1)).toMatchObject([{ signal: Signal.Liquidation, price: 0 }]);
    expect(bars.profitsWithCosts.at(1)).toBe(-1);
  });

  it('charges the funding of a bar in the next bar to the positions active at its start on their value at its open', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Buy, price: 100, size: 2 },
          { signal: Signal.Sell, price: 100, size: 1 },
        ],
      },
      {
        ...BASE_BAR,
        fundingRate: 0.01,
        prices: createPrices(110),
        signals: [
          { signal: Signal.Exit, price: 110, entrySignalReferences: [{ barIndex: 0, signalIndex: 1 }] },
          { signal: Signal.Buy, price: 110, size: 1 },
        ],
      },
      {
        ...BASE_BAR,
        fundingRate: 0.001,
        prices: createPrices(120),
        signals: [],
      },
      {
        ...BASE_BAR,
        fundingRate: 0.1,
        prices: createPrices(130),
        signals: [],
      },
    ]);

    runStep(bars, 0);
    const fundingPaid: number[] = bars.getIndices().map((i) => getCosts(bars, i));
    const FUNDING_OF_SECOND_BAR: number = 0.01 * 2 * 1.1 - 0.01 * 1 * 1.1;

    expect(fundingPaid[0]).toBe(0);
    expect(fundingPaid[1]).toBe(0);
    expect(fundingPaid[2]).toBeCloseTo(FUNDING_OF_SECOND_BAR, 10);
    expect(fundingPaid[3]).toBeCloseTo(FUNDING_OF_SECOND_BAR + 0.001 * 2 * 1.2 + 0.001 * 1 * (120 / 110), 10);
  });

  it('charges the funding of a bar that ran tick by tick once in the next bar to the positions active at its start', () => {
    const bars: Bars = createBacktestBars([
      {
        ...BASE_BAR,
        prices: createPrices(100),
        signals: [
          { signal: Signal.Buy, price: 100, size: 1 },
          { signal: Signal.Buy, price: 100, size: 2 },
        ],
      },
    ]);

    const state: BacktesterState = {};
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.add(1, createPrices(110), 0);
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.setPrices(1, createPrices(105));
    bars.addSignal({ signal: Signal.Exit, price: 105, entrySignalReferences: [{ barIndex: 0, signalIndex: 0 }] });
    bars.addSignal({ signal: Signal.Buy, price: 105, size: 1 });
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.setPrices(1, createPrices(106));
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.setPrices(1, { open: 110, high: 110, low: 105, close: 106 });
    bars.fundingRates.set(1, 0.01);
    bars.add(2, createPrices(107), 0);
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    bars.setPrices(2, createPrices(108));
    backtester.stepCalcBacktestPerformance(bars, state, 0);

    expect(getCosts(bars, 1)).toBe(0);
    expect(getCosts(bars, 2)).toBeCloseTo(0.01 * 3 * 1.1, 10);
  });
});
