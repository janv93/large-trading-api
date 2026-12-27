import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Direction, MarketStructureType, PivotPointSide, Signal } from '@shared';
import { BacktesterState, MarketStructureState } from '@interfaces';
import LiveWorkerLifecycle from '../../../src/backtesting/live/worker-lifecycle';
import MarketStructure from '../../../src/strategies/market-structure';
import MarketStructureController from '../../../src/patterns/pivot-point/market-structure';
import { createBarRow, createBars, createPrices } from '../../bar-helpers';

afterEach(() => {
  jest.restoreAllMocks();
});

function interpolate(anchors: number[][]): number[] {
  const prices: number[] = [];

  for (let segment = 1; segment < anchors.length; segment++) {
    const [startIndex, startPrice] = anchors[segment - 1];
    const [endIndex, endPrice] = anchors[segment];

    for (let i = startIndex; i < endIndex; i++) {
      prices.push(startPrice + ((endPrice - startPrice) * (i - startIndex)) / (endIndex - startIndex));
    }
  }

  prices.push(anchors.at(-1)![1]);
  return prices;
}

describe('market structure', () => {
  it.each([
    [1, 14],
    [1, 15],
    [1, 16],
    [-1, 14],
    [-1, 15],
    [-1, 16],
  ])('requires alternating pivots before updating the streak, direction %s, repeated extreme %s', (reflection, extreme) => {
    const controller = new MarketStructureController();
    const state: MarketStructureState = {};
    const bars: Bars = createBars();
    const RANGES: number[][] = [
      [10, 5],
      [15, 6],
      [12, 7],
      [14, 8],
      [11, 9],
      [extreme, 10],
      [13, 11],
      [14, 8],
      [15, 9],
      [18, 10],
      [16, 11],
      [15, 12],
    ];

    for (let index = 0; index < RANGES.length; index++) {
      const [high, low] = RANGES[index];
      bars.add(index * 60_000, createPrices(100 + (reflection * (high + low)) / 2), 100);
      bars.highPrices.set(index, 100 + (reflection === 1 ? high : -low));
      bars.lowPrices.set(index, 100 + (reflection === 1 ? low : -high));
      expect(controller.stepMarketStructure(bars, state, 1)).toBeUndefined();
      expect(bars.marketStructures.get(index)).toBeUndefined();

      if (index === 7) {
        expect(state.highIndex).toBe(reflection === 1 ? 1 : undefined);
        expect(state.lowIndex).toBe(reflection === 1 ? undefined : 1);
        expect(state.pivotTrend).toBeUndefined();
      }
    }

    const pivotIndexes: number[] = bars.getIndices().filter((i) => bars.pivotPoints.get(i));
    expect(pivotIndexes).toEqual([1, 7, 9]);
    expect(bars.pivotPoints.get(1)?.side).toBe(reflection === 1 ? PivotPointSide.High : PivotPointSide.Low);
    expect(bars.pivotPoints.get(7)?.side).toBe(reflection === 1 ? PivotPointSide.Low : PivotPointSide.High);
    expect(bars.pivotPoints.get(9)?.marketStructure).toBe(reflection === 1 ? MarketStructureType.HH : MarketStructureType.LL);
    expect(bars.marketStructures.get(10)).toEqual({ direction: reflection === 1 ? Direction.Up : Direction.Down, streak: 1 });
  });

  it.each([
    [1, 21],
    [-1, 21],
    [1, 20],
    [-1, 20],
  ])('does not revive a broken streak when the breaking bar becomes a pivot, direction %s, extreme %s', (reflection, extreme) => {
    const controller = new MarketStructureController();
    const state: MarketStructureState = {};
    const bars: Bars = createBars();
    const direction: Direction = reflection === 1 ? Direction.Up : Direction.Down;
    const oppositeDirection: Direction = reflection === 1 ? Direction.Down : Direction.Up;

    for (const price of [10, 14, 11, 16, 12, 18, 13, 20, 14, 19]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(100 + reflection * price), 100);
      controller.stepMarketStructure(bars, state, 1);
    }

    bars.add(10 * 60_000, createPrices(100 + reflection * 17), 100);
    bars.highPrices.set(10, 100 + (reflection === 1 ? extreme : -13));
    bars.lowPrices.set(10, 100 + (reflection === 1 ? 13 : -extreme));
    expect(controller.stepMarketStructure(bars, state, 1)).toBe(oppositeDirection);
    expect(bars.marketStructures.get(9)).toEqual({ direction, streak: 6 });
    bars.add(11 * 60_000, createPrices(100 + reflection * 18), 100);
    bars.highPrices.set(11, 100 + (reflection === 1 ? 18 : -12));
    bars.lowPrices.set(11, 100 + (reflection === 1 ? 12 : -18));
    controller.stepMarketStructure(bars, state, 1);
    expect(bars.marketStructures.get(10)).toEqual({ direction: oppositeDirection, streak: 1 });
    bars.add(12 * 60_000, createPrices(100 + reflection * 17), 100);
    expect(controller.stepMarketStructure(bars, state, 1)).toBe(extreme > 20 ? direction : undefined);
    expect(state.trend).toEqual({ direction: extreme > 20 ? direction : oppositeDirection, streak: extreme > 20 ? 1 : 0 });
    bars.add(13 * 60_000, createPrices(100 + reflection * 17), 100);
    controller.stepMarketStructure(bars, state, 1);
    expect(bars.marketStructures.get(12)).toEqual({ direction: extreme > 20 ? direction : oppositeDirection, streak: 1 });
  });

  it.each([1, -1])('confirms after five completed bars and never erases confirmed pivots, direction %s', (reflection) => {
    const controller = new MarketStructureController();
    const state: MarketStructureState = {};
    const bars: Bars = createBars();
    const prices: number[] = interpolate([
      [0, 100],
      [6, 130],
      [12, 105],
      [18, 140],
      [24, 115],
      [30, 150],
      [36, 125],
      [42, 160],
      [48, 135],
      [54, 155],
      [58, 145],
      [60, 150],
      [61, 170],
      [62, 144],
      [68, 136],
      [74, 150],
    ]);
    const direction: Direction = reflection === 1 ? Direction.Up : Direction.Down;
    const oppositeDirection: Direction = reflection === 1 ? Direction.Down : Direction.Up;
    const label: MarketStructureType = reflection === 1 ? MarketStructureType.LH : MarketStructureType.HL;

    for (let index = 0; index < prices.length; index++) {
      bars.add(index * 60_000, createPrices(300 + reflection * prices[index]), 100);
      const reversal: Direction | undefined = controller.stepMarketStructure(bars, state, 5);
      expect(bars.marketStructures.get(index)).toBeUndefined();

      if (index >= 54 && index < 60) expect(bars.pivotPoints.get(54)).toBeUndefined();

      if (index === 60) {
        expect(reversal).toBe(oppositeDirection);
        expect(bars.marketStructures.get(59)).toEqual({ direction, streak: 6 });
      }

      if (index >= 60) expect(bars.pivotPoints.get(54)?.marketStructure).toBe(label);

      if (index === 67) {
        expect(bars.pivotPoints.get(61)).toBeUndefined();
        expect(state.pivotTrend).toEqual({ direction: oppositeDirection, streak: 1 });
      }
    }
  });

  it.each([1, -1])('checks each tick without retaining its price or reversal, direction %s', (reflection) => {
    const controller = new MarketStructureController();
    const state: MarketStructureState = {};
    const bars: Bars = createBars();
    const direction: Direction = reflection === 1 ? Direction.Up : Direction.Down;
    const oppositeDirection: Direction = reflection === 1 ? Direction.Down : Direction.Up;

    for (const price of [10, 14, 11, 16, 12, 18, 13, 20, 14, 19, 15]) {
      bars.add(bars.lengthAtIndex * 60_000, createPrices(100 + reflection * price), 100);
      controller.stepMarketStructure(bars, state, 1);
    }

    expect(bars.marketStructures.get(9)).toEqual({ direction, streak: 6 });
    const completedState: string = JSON.stringify(state);

    for (const tick of [14, 13, 16, 13]) {
      const price: number = 100 + reflection * tick;
      bars.setPrices(10, createPrices(price));
      expect(controller.stepMarketStructure(bars, state, 1)).toBe(tick < 14 ? oppositeDirection : undefined);
      expect(JSON.stringify(state)).toBe(completedState);
      expect(bars.marketStructures.get(10)).toBeUndefined();
    }

    bars.setPrices(10, {
      open: 100 + reflection * 15,
      high: 100 + (reflection === 1 ? 16 : -13),
      low: 100 + (reflection === 1 ? 13 : -16),
      close: 100 + reflection * 13,
    });

    bars.add(11 * 60_000, createPrices(100 + reflection * 15), 100);
    expect(controller.stepMarketStructure(bars, state, 1)).toBeUndefined();
    expect(bars.marketStructures.get(10)).toEqual({ direction: oppositeDirection, streak: 1 });
    bars.add(12 * 60_000, createPrices(100 + reflection * 16), 100);
    expect(controller.stepMarketStructure(bars, state, 1)).toBeUndefined();
    expect(bars.marketStructures.get(11)).toEqual({ direction: oppositeDirection, streak: 2 });
  });
});

describe('market structure strategy', () => {
  it.each([1, -1])('signals at the first confirmed opposite pivot and retains the reason, direction %s', (reflection) => {
    const strategy = new MarketStructure();
    const state: any = {};
    const bars: Bars = createBars();
    const signals: any[] = [];
    const prices: number[] = interpolate([
      [0, 100],
      [6, 130],
      [12, 105],
      [18, 140],
      [24, 115],
      [30, 150],
      [36, 125],
      [42, 160],
      [48, 135],
      [54, 155],
      [58, 145],
      [60, 150],
      [61, 170],
      [62, 144],
      [68, 136],
      [74, 150],
    ]);

    for (let index = 0; index < prices.length; index++) {
      bars.add(index * 60_000, createPrices(300 + reflection * prices[index]), 100);
      state.barDone = false;
      strategy.stepSetSignals(bars, state, { space: 5 });
      expect(state.barDone).toBe(bars.getSignals(index).length > 0);
      signals.push(...bars.getSignals(index).map((signal) => ({ index, ...signal })));
    }

    expect(signals).toEqual([{ index: 60, signal: reflection === 1 ? Signal.Sell : Signal.Buy, size: 6, price: 300 + reflection * 150 }]);
    expect(bars.pivotPoints.get(54)?.marketStructure).toBe(reflection === 1 ? MarketStructureType.LH : MarketStructureType.HL);
  });

  it.each([1, -1])('finishes the live bar on its first price break, direction %s', async (reflection) => {
    const strategy = new MarketStructure();
    const backtester = { stepCalcBacktestPerformance: (_bars: Bars, _state: BacktesterState, _commission: number) => undefined };
    const lifecycle = new LiveWorkerLifecycle(createBars(), strategy, backtester, { space: 1 }, 0);
    const bars: Bars = (lifecycle as any).bars;
    const prices: number[] = [10, 14, 11, 16, 12, 18, 13, 20, 14, 19].map((price) => 100 + reflection * price);
    await lifecycle.addCompletedBars(createBars(prices.map((price, i) => createBarRow(i * 60_000, price))));
    const step = jest.spyOn(strategy, 'stepSetSignals');
    await lifecycle.processPriceTick({ price: 100 + reflection * 13, time: 600_000 });
    const signal: Signal = reflection === 1 ? Signal.Sell : Signal.Buy;

    expect(bars.index).toBe(10);
    expect(bars.getSignals(10)).toEqual([{ signal, size: 6, price: 100 + reflection * 13 }]);
    expect(step.mock.calls[0][1].barDone).toBe(true);

    for (const price of [16, 12, 15]) {
      await lifecycle.processPriceTick({ price: 100 + reflection * price, time: 600_000 });
      expect(bars.index).toBe(10);
      expect(bars.getSignals(10)).toHaveLength(1);
      expect(bars.marketStructures.get(10)).toBeUndefined();
    }

    expect(step).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(11 * 60_000);
    lifecycle.finalizeBar(0);
    await lifecycle.processPriceTick({ price: 100 + reflection * 16, time: 660_000 });
    expect(bars.index).toBe(11);
    expect(bars.marketStructures.get(10)).toEqual({ direction: reflection === 1 ? Direction.Down : Direction.Up, streak: 1 });
  });

  it.each([1, 4, 5, 8])('uses the previous completed streak %s for qualification and size', (streak) => {
    jest.spyOn(MarketStructureController.prototype, 'stepMarketStructure').mockReturnValue(Direction.Down);
    const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 90)]);
    bars.marketStructures.set(0, { direction: Direction.Up, streak });
    const state: any = {};
    new MarketStructure().stepSetSignals(bars, state, { space: 5 });

    expect(bars.getSignals(1)).toEqual(streak > 4 ? [{ signal: Signal.Sell, size: streak, price: 90 }] : []);
    expect(!!state.barDone).toBe(streak > 4);
  });

  it('does not signal without a reversal', () => {
    jest.spyOn(MarketStructureController.prototype, 'stepMarketStructure').mockReturnValue(undefined);
    const bars: Bars = createBars([createBarRow(0, 100), createBarRow(60_000, 110)]);
    bars.marketStructures.set(0, { direction: Direction.Up, streak: 6 });
    const state: any = {};
    new MarketStructure().stepSetSignals(bars, state, { space: 5 });

    expect(bars.getSignals(1)).toEqual([]);
    expect(state.barDone).toBeUndefined();
  });
});
