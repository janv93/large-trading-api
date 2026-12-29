import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, LinearFunction, Signal, Slope, TrendLine, TrendLinePosition } from '@shared';
import { BacktesterState } from '@interfaces';
import Backtester from '../../src/backtesting/backtester/backtester';
import TrendLineController from '../../src/patterns/trend-line/trend-line';
import TrendLineBreakthrough from '../../src/strategies/trend-line';
import { createBarRow, createBars, createPrices } from '../bar-helpers';

describe('trend-line breakthrough strategy', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    { signal: Signal.Buy, prices: { open: 99, high: 106, low: 98, close: 103 }, entryPrice: 100 },
    { signal: Signal.Buy, prices: { open: 100, high: 106, low: 100, close: 104 }, entryPrice: 100 },
    { signal: Signal.Buy, prices: { open: 100.2, high: 110, low: 100.1, close: 108 }, entryPrice: 100.2 },
    { signal: Signal.Buy, prices: { open: 100.2, high: 110, low: 98, close: 108 }, entryPrice: 100.2 },
    { signal: Signal.Buy, prices: createPrices(100.1), entryPrice: 100.1 },
    { signal: Signal.Sell, prices: { open: 101, high: 102, low: 94, close: 97 }, entryPrice: 100 },
    { signal: Signal.Sell, prices: { open: 100, high: 100, low: 94, close: 96 }, entryPrice: 100 },
    { signal: Signal.Sell, prices: { open: 99.8, high: 99.9, low: 90, close: 92 }, entryPrice: 99.8 },
    { signal: Signal.Sell, prices: { open: 99.8, high: 102, low: 90, close: 92 }, entryPrice: 99.8 },
    { signal: Signal.Sell, prices: createPrices(99.9), entryPrice: 99.9 },
    { signal: Signal.Buy, prices: { open: 105, high: 110, low: 104, close: 108 }, entryPrice: undefined },
    { signal: Signal.Buy, prices: { open: 105, high: 110, low: 100.1, close: 108 }, entryPrice: undefined },
    { signal: Signal.Buy, prices: createPrices(105), entryPrice: undefined },
    { signal: Signal.Sell, prices: { open: 95, high: 96, low: 90, close: 92 }, entryPrice: undefined },
    { signal: Signal.Sell, prices: { open: 95, high: 99.9, low: 90, close: 92 }, entryPrice: undefined },
    { signal: Signal.Sell, prices: createPrices(95), entryPrice: undefined },
  ])('enters $signal at the first price beyond the line or rejects it within $prices', ({ signal, prices, entryPrice }) => {
    const historyPrice: number = signal === Signal.Buy ? 90 : 110;
    const bars: Bars = createBars(Array.from({ length: 71 }, (_value, i) => createBarRow(i * 60_000, historyPrice)));
    const startPrice: number = signal === Signal.Buy ? 115 : 85;
    const endPrice: number = signal === Signal.Buy ? 105 : 95;
    bars.setPrices(10, createPrices(startPrice));
    bars.setPrices(50, createPrices(endPrice));
    bars.setPrices(70, prices);

    const trendLine: TrendLine = {
      function: new LinearFunction(10, startPrice, 50, endPrice),
      startIndex: 10,
      endIndex: 50,
      length: 40,
      slope: signal === Signal.Buy ? Slope.Descending : Slope.Ascending,
      position: signal === Signal.Buy ? TrendLinePosition.Above : TrendLinePosition.Below,
      againstTrend: true,
    };

    bars.trendLines.set(10, [trendLine]);
    const state = { trendLines: { confirmedTrendLines: [trendLine] } };
    const strategy = new TrendLineBreakthrough();
    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });

    expect(bars.trendLines.get(10)).toEqual([{ ...trendLine, breakThroughIndex: 70 }]);
    expect(trendLine.function.getY(70)).toBe(100);
    const backtester = new Backtester();
    const backtesterState: BacktesterState = {};
    backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

    if (entryPrice === undefined) {
      expect(bars.getSignals(70)).toEqual([]);
      expect(backtesterState.positions).toEqual([]);

      const pullbackPrice: number = signal === Signal.Buy ? 100.1 : 99.9;
      bars.setPrices(70, createPrices(pullbackPrice));
      strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });
      backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

      expect(bars.getSignals(70)).toEqual([]);
      expect(backtesterState.positions).toEqual([]);
      return;
    }

    expect(bars.getSignals(70)).toHaveLength(1);
    expect(bars.getSignals(70)[0]).toMatchObject({ signal, price: entryPrice, size: 0.4 });
    expect(backtesterState.positions).toHaveLength(1);
    expect(backtesterState.positions![0].entryPrice).toBe(entryPrice);

    bars.setPrices(70, createPrices(entryPrice));
    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });
    backtester.stepCalcBacktestPerformance(bars, backtesterState, 0);

    expect(bars.getSignals(70)).toHaveLength(1);
    expect(bars.getSignals(70)[0].price).toBe(entryPrice);
    expect(backtesterState.positions).toHaveLength(1);
    expect(bars.profitsWithCosts.at(70)).toBe(0);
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
      const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, previousPrice), createBarRow(120_000, entryPrice)]);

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

      expect(bars.getSignals(2)).toHaveLength(accepted ? 1 : 0);

      if (accepted) {
        expect(bars.getSignals(2)[0]).toMatchObject({ signal, price: entryPrice });
      }
    },
  );

  it('creates a plain signal only for a newly returned breakthrough', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 10)]);

    const trendLine: TrendLine = {
      function: new LinearFunction(0, 10),
      startIndex: 0,
      endIndex: 0,
      breakThroughIndex: 1,
      length: 2,
      slope: Slope.Ascending,
      position: TrendLinePosition.Above,
    };

    bars.trendLineBreakthroughs.set(1, [trendLine]);
    jest.spyOn(TrendLineController.prototype, 'stepTrendLines').mockImplementation(() => undefined);
    jest.spyOn(TrendLineController.prototype, 'stepTrendLineBreakthroughs').mockReturnValueOnce([trendLine]).mockReturnValueOnce([]);
    const strategy = new TrendLineBreakthrough();
    const state = {};

    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });
    strategy.stepSetSignals(bars, state, { percentOfProfit: 0.5 });

    expect(bars.getSignals(1)).toHaveLength(1);

    expect(bars.getSignals(1)[0]).toEqual(
      expect.objectContaining({
        signal: Signal.Buy,
      }),
    );

    expect(bars.getSignals(1)[0]).not.toHaveProperty('uniqueIdentifier');
  });
});
