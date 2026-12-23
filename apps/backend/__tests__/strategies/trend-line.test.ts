import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, LinearFunction, Signal, Slope, Timeframe, TrendLine, TrendLinePosition } from '@shared';
import { BacktesterState } from '@interfaces';
import Backtester from '../../src/backtesting/backtester/backtester';
import TrendLineController from '../../src/patterns/trend-line/trend-line';
import TrendLineBreakthrough from '../../src/strategies/trend-line';

function createBar(openTime: number, price: number): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: openTime },
    prices: { open: price, high: price, low: price, close: price },
    volume: 0,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}

describe('trend-line breakthrough strategy', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    { signal: Signal.Buy, prices: { open: 99, high: 106, low: 98, close: 103 }, entryPrice: 100 },
    { signal: Signal.Buy, prices: { open: 100, high: 106, low: 100, close: 104 }, entryPrice: 100 },
    { signal: Signal.Buy, prices: { open: 100.2, high: 110, low: 100.1, close: 108 }, entryPrice: 100.1 },
    { signal: Signal.Buy, prices: { open: 100.1, high: 100.1, low: 100.1, close: 100.1 }, entryPrice: 100.1 },
    { signal: Signal.Sell, prices: { open: 101, high: 102, low: 94, close: 97 }, entryPrice: 100 },
    { signal: Signal.Sell, prices: { open: 100, high: 100, low: 94, close: 96 }, entryPrice: 100 },
    { signal: Signal.Sell, prices: { open: 99.8, high: 99.9, low: 90, close: 92 }, entryPrice: 99.9 },
    { signal: Signal.Sell, prices: { open: 99.9, high: 99.9, low: 99.9, close: 99.9 }, entryPrice: 99.9 },
    { signal: Signal.Buy, prices: { open: 105, high: 110, low: 104, close: 108 }, entryPrice: undefined },
    { signal: Signal.Buy, prices: { open: 105, high: 105, low: 105, close: 105 }, entryPrice: undefined },
    { signal: Signal.Sell, prices: { open: 95, high: 96, low: 90, close: 92 }, entryPrice: undefined },
    { signal: Signal.Sell, prices: { open: 95, high: 95, low: 95, close: 95 }, entryPrice: undefined },
  ])('limits or rejects $signal entries within $prices', ({ signal, prices, entryPrice }) => {
    const historyPrice: number = signal === Signal.Buy ? 90 : 110;
    const bars: Bar[] = Array.from({ length: 71 }, (_value, i) => createBar(i * 60_000, historyPrice));
    const startPrice: number = signal === Signal.Buy ? 115 : 85;
    const endPrice: number = signal === Signal.Buy ? 105 : 95;
    bars[10] = createBar(10 * 60_000, startPrice);
    bars[50] = createBar(50 * 60_000, endPrice);
    bars[70].prices = prices;

    const trendLine: TrendLine = {
      function: new LinearFunction(10, startPrice, 50, endPrice),
      startIndex: 10,
      endIndex: 50,
      length: 40,
      slope: signal === Signal.Buy ? Slope.Descending : Slope.Ascending,
      position: signal === Signal.Buy ? TrendLinePosition.Above : TrendLinePosition.Below,
      againstTrend: true,
    };

    bars[10].chart = { trendLines: [trendLine] };
    const state = { trendLines: { confirmedTrendLines: [trendLine] } };
    const strategy = new TrendLineBreakthrough();
    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });

    expect(trendLine.breakThroughIndex).toBe(70);
    expect(trendLine.function.getY(70)).toBe(100);
    const backtester = new Backtester();
    const backtesterState: BacktesterState = {};
    backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

    if (entryPrice === undefined) {
      expect(bars[70].backtest.signals).toEqual([]);
      expect(backtesterState.positions).toEqual([]);

      const pullbackPrice: number = signal === Signal.Buy ? 100.1 : 99.9;
      bars[70].prices = { open: pullbackPrice, high: pullbackPrice, low: pullbackPrice, close: pullbackPrice };
      strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });
      backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

      expect(bars[70].backtest.signals).toEqual([]);
      expect(backtesterState.positions).toEqual([]);
      return;
    }

    expect(bars[70].backtest.signals).toHaveLength(1);
    expect(bars[70].backtest.signals[0]).toMatchObject({ signal, price: entryPrice, size: 0.4 });
    expect(backtesterState.positions).toHaveLength(1);
    expect(backtesterState.positions![0].entryPrice).toBe(entryPrice);

    bars[70].prices = { open: entryPrice, high: entryPrice, low: entryPrice, close: entryPrice };
    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });
    backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

    expect(bars[70].backtest.signals).toHaveLength(1);
    expect(bars[70].backtest.signals[0].price).toBe(entryPrice);
    expect(backtesterState.positions).toHaveLength(1);
    expect(bars[70].backtest.profitWithCosts).toBe(0);
  });

  it.each([
    { signal: Signal.Buy, previousPrice: 200, entryPrice: 150, accepted: true },
    { signal: Signal.Buy, previousPrice: 200, entryPrice: 150.01, accepted: false },
    { signal: Signal.Sell, previousPrice: 200, entryPrice: 50, accepted: true },
    { signal: Signal.Sell, previousPrice: 200, entryPrice: 49.99, accepted: false },
    { signal: Signal.Buy, previousPrice: 100, entryPrice: 100, accepted: true },
    { signal: Signal.Buy, previousPrice: 100, entryPrice: 100.01, accepted: false },
    { signal: Signal.Sell, previousPrice: 100, entryPrice: 99.99, accepted: false },
  ])(
    'checks the half-average-move limit for $signal at $entryPrice after $previousPrice',
    ({ signal, previousPrice, entryPrice, accepted }) => {
      const bars: Bar[] = [createBar(0, 100), createBar(60_000, previousPrice), createBar(120_000, entryPrice)];

      const trendLine: TrendLine = {
        function: new LinearFunction(0, 100),
        startIndex: 0,
        endIndex: 2,
        breakThroughIndex: 2,
        length: 2,
        slope: signal === Signal.Buy ? Slope.Descending : Slope.Ascending,
        position: signal === Signal.Buy ? TrendLinePosition.Above : TrendLinePosition.Below,
      };

      jest.spyOn(TrendLineController.prototype, 'stepTrendLines').mockImplementation(() => undefined);
      jest.spyOn(TrendLineController.prototype, 'stepTrendLineBreakthroughs').mockReturnValue([trendLine]);
      new TrendLineBreakthrough().stepSetSignals(bars, {}, { percentOfProfit: 0.5 });

      expect(bars[2].backtest.signals).toHaveLength(accepted ? 1 : 0);

      if (accepted) {
        expect(bars[2].backtest.signals[0]).toMatchObject({ signal, price: entryPrice });
      }
    },
  );

  it('creates a plain signal only for a newly returned breakthrough', () => {
    const bars: Bar[] = [createBar(0, 10), createBar(60_000, 10)];

    const trendLine: TrendLine = {
      function: new LinearFunction(0, 10),
      startIndex: 0,
      endIndex: 0,
      breakThroughIndex: 1,
      length: 2,
      slope: Slope.Ascending,
      position: TrendLinePosition.Above,
    };

    bars[1].chart = { trendLineBreakthroughs: [trendLine] };
    jest.spyOn(TrendLineController.prototype, 'stepTrendLines').mockImplementation(() => undefined);
    jest.spyOn(TrendLineController.prototype, 'stepTrendLineBreakthroughs').mockReturnValueOnce([trendLine]).mockReturnValueOnce([]);
    const strategy = new TrendLineBreakthrough();
    const state = {};

    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });
    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });

    expect(bars[1].backtest.signals).toHaveLength(1);

    expect(bars[1].backtest.signals[0]).toEqual(
      expect.objectContaining({
        signal: Signal.Buy,
      }),
    );

    expect(bars[1].backtest.signals[0]).not.toHaveProperty('uniqueIdentifier');
  });
});
