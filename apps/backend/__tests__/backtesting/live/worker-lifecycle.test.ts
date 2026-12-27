import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  BarPrices,
  Bars,
  Exchange,
  LinearFunction,
  NumberColumn,
  PivotPointSide,
  RsiDivergenceData,
  Signal,
  Slope,
  StrategyParams,
  Timeframe,
  TrendLine,
  TrendLinePosition,
  decodeBars,
} from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import { clock, createSignal } from '@utils';
import TrendLineController from '../../../src/patterns/trend-line/trend-line';
import CandlestickPatterns from '../../../src/strategies/candlestick-patterns';
import Ema from '../../../src/strategies/ema';
import Macd from '../../../src/strategies/macd';
import MarketStructure from '../../../src/strategies/market-structure';
import MeanReversion from '../../../src/strategies/mean-reversion';
import Rsi from '../../../src/strategies/rsi';
import RsiDivergence from '../../../src/strategies/rsi-divergence';
import TrendLineBreakthrough from '../../../src/strategies/trend-line';
import Backtester from '../../../src/backtesting/backtester/backtester';
import LiveWorkerLifecycle from '../../../src/backtesting/live/worker-lifecycle';
import { createBarRow, createBars, createPrices, getOpenTimes } from '../../bar-helpers';

class RecordingBacktester {
  public readonly calls: any[] = [];

  public stepCalcBacktestPerformance(bars: Bars, state: BacktesterState): void {
    this.calls.push({
      openTime: bars.openTimes.at(bars.index),
      prices: bars.getPrices(bars.index),
      incomingProfit: state.profitWithCosts ?? 0,
      signalIdentifiers: bars.getSignals(bars.index).map((s) => s.uniqueIdentifier),
    });

    state.profitWithCosts = (state.profitWithCosts ?? 0) + bars.closePrices.at(bars.index);
    bars.profitsWithCosts.set(bars.index, state.profitWithCosts);
  }
}

class CumulativeStrategy {
  public activeCalls = 0;

  public stepSetSignals(bars: Bars, state: StrategyState): void {
    if (bars.lengthAtIndex === 1) return;

    this.activeCalls++;
    const i: number = bars.index;
    const price: number = bars.closePrices.at(i);
    const pattern = this.activeCalls === 1 ? { hammer: true } : { doji: true };
    const previousDivergence: RsiDivergenceData | undefined = bars.rsiDivergences.get(i);
    const previousBreakthroughs: readonly TrendLine[] = bars.trendLineBreakthroughs.get(i) ?? [];

    bars.candlestickPatterns.set(i, { ...bars.candlestickPatterns.get(i), ...pattern });

    bars.rsiDivergences.set(i, {
      regular: (previousDivergence?.regular ?? 0) + 1,
      originTrendLines: [...(previousDivergence?.originTrendLines ?? []), createTrendLine(this.activeCalls)],
    });

    bars.trendLineBreakthroughs.set(i, [...previousBreakthroughs, createTrendLine(this.activeCalls)]);

    bars.addSignal(
      createSignal({
        uniqueIdentifier: 'one-entry',
        signal: Signal.Buy,
        size: 1,
        price,
      }),
    );

    state.lastPrice = price;
  }
}

class FreezingStrategy {
  public readonly incomingBarDone: (boolean | undefined)[] = [];
  public readonly incomingMarkers: (number | undefined)[] = [];
  public readonly prices: BarPrices[] = [];
  public calls = 0;

  public stepSetSignals(bars: Bars, state: StrategyState): void {
    if (bars.lengthAtIndex === 1) {
      state.marker = 0;
      return;
    }

    const price: number = bars.closePrices.at(bars.index);
    this.calls++;
    this.prices.push(bars.getPrices(bars.index));
    this.incomingBarDone.push(state.barDone);
    this.incomingMarkers.push(state.marker);
    state.marker = price;

    if (price === 13) {
      bars.emas.getOrAdd(1).set(bars.index, price);
      bars.addSignal({ signal: Signal.Buy, size: 1, price });
      state.barDone = true;
    }
  }
}

class EarlierBarWriterStrategy {
  public stepSetSignals(bars: Bars): void {
    const price: number = bars.closePrices.at(bars.index);
    if (price === 13) bars.smas.getOrAdd(2).set(0, price);
    if (price === 14) bars.smas.getOrAdd(2).set(0, NaN);
  }
}

class DuplicateBuyStrategy {
  public stepSetSignals(bars: Bars): void {
    if (bars.lengthAtIndex === 1) return;

    bars.addSignal(
      createSignal({
        uniqueIdentifier: Signal.Buy,
        signal: Signal.Buy,
        size: 1,
        price: bars.closePrices.at(bars.index),
      }),
    );
  }
}

class CompletingDuplicateBuyStrategy {
  public stepSetSignals(bars: Bars, state: StrategyState): void {
    if (bars.lengthAtIndex === 1) return;
    const price: number = bars.closePrices.at(bars.index);

    bars.addSignal(
      createSignal({
        uniqueIdentifier: Signal.Buy,
        signal: Signal.Buy,
        size: 1,
        price,
      }),
    );

    if (price === 102) state.barDone = true;
  }
}

class ReentryStrategy {
  public stepSetSignals(bars: Bars): void {
    if (bars.lengthAtIndex === 1) return;
    const price: number = bars.closePrices.at(bars.index);
    bars.addSignal(createSignal({ uniqueIdentifier: Signal.ExitAll, signal: Signal.ExitAll, price }));
    bars.addSignal(createSignal({ uniqueIdentifier: Signal.Buy, signal: Signal.Buy, size: 1, price }));
  }
}

class TrailingEntryStrategy {
  public stepSetSignals(bars: Bars): void {
    if (bars.lengthAtIndex === 1) return;

    bars.addSignal(
      createSignal({
        uniqueIdentifier: 'trailing-entry',
        signal: Signal.Buy,
        size: 1,
        price: bars.closePrices.at(bars.index),
        positionExitTrigger: { tSl: { stopLoss: 0.1 } },
      }),
    );
  }
}

class StopLossStrategy {
  public stepSetSignals(bars: Bars): void {
    if (bars.lengthAtIndex !== 1) return;

    bars.addSignal(
      createSignal({
        uniqueIdentifier: 'stop-loss-entry',
        signal: Signal.Buy,
        size: 1,
        price: bars.closePrices.at(0),
        positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
      }),
    );
  }
}

class VolatilityEntryStrategy {
  public stepSetSignals(bars: Bars): void {
    if (bars.lengthAtIndex !== 3) return;

    bars.addSignal(
      createSignal({
        uniqueIdentifier: 'volatility-entry',
        signal: Signal.Buy,
        size: 1,
        price: bars.closePrices.at(bars.index),
        positionExitTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
      }),
    );
  }
}

class BarReferenceStrategy {
  public referencesMatched = true;
  public bars?: Bars;
  public state?: StrategyState;

  public stepSetSignals(bars: Bars, state: StrategyState): void {
    if (bars.lengthAtIndex === 1) {
      this.bars = bars;
      this.state = state;
      state.pivotPoint = { space: 1, side: PivotPointSide.High };
      bars.pivotPoints.set(0, state.pivotPoint);
      return;
    }

    this.referencesMatched &&= state.pivotPoint === bars.pivotPoints.get(0) && this.bars === bars && this.state === state;
    state.pivotPoint = { ...state.pivotPoint, space: bars.lengthAtIndex };
    bars.pivotPoints.set(0, state.pivotPoint);
  }
}

class RetainedBreakthroughStrategy {
  public readonly incomingConfirmedCounts: number[] = [];
  public readonly incomingOriginBreakThroughIndexes: (number | undefined)[] = [];
  public readonly newBreakthroughCounts: number[] = [];
  private readonly controller = new TrendLineController();

  public stepSetSignals(bars: Bars, state: StrategyState): void {
    state.trendLines ??= {};

    if (bars.lengthAtIndex === 1) {
      const trendLine: TrendLine = {
        function: new LinearFunction(0, 10),
        startIndex: 0,
        endIndex: 0,
        length: 2,
        slope: Slope.Ascending,
        position: TrendLinePosition.Above,
      };

      state.trendLines.confirmedTrendLines = [trendLine];
      bars.trendLines.set(0, [trendLine]);
      return;
    }

    this.incomingConfirmedCounts.push(state.trendLines.confirmedTrendLines.length);
    this.incomingOriginBreakThroughIndexes.push(bars.trendLines.get(0)?.[0]?.breakThroughIndex);
    const breakthroughs: TrendLine[] = this.controller.stepTrendLineBreakthroughs(bars, state.trendLines, false);
    this.newBreakthroughCounts.push(breakthroughs.length);
  }
}

class AccumulatingConfirmedTrendLineStrategy {
  public readonly incomingConfirmedCounts: number[] = [];
  public readonly incomingChartCounts: number[] = [];
  public readonly retainedReferencesMatched: boolean[] = [];

  public stepSetSignals(bars: Bars, state: StrategyState): void {
    state.trendLines ??= {};
    state.trendLines.confirmedTrendLines ??= [];
    if (bars.lengthAtIndex === 1) return;

    this.incomingConfirmedCounts.push(state.trendLines.confirmedTrendLines.length);
    this.incomingChartCounts.push(bars.trendLines.get(0)?.length ?? 0);

    if (state.trendLines.confirmedTrendLines.length > 0) {
      this.retainedReferencesMatched.push(state.trendLines.confirmedTrendLines[0] === bars.trendLines.get(0)?.[0]);
    }

    if (state.trendLines.confirmedTrendLines.length > 0) return;

    const trendLine: TrendLine = createTrendLine(bars.lengthAtIndex - 1);
    state.trendLines.confirmedTrendLines.push(trendLine);
    bars.trendLines.set(trendLine.startIndex, [trendLine]);
  }
}

class ExpiringTrendLineStrategy {
  public readonly incomingConfirmedCounts: number[] = [];
  public readonly incomingChartCounts: number[] = [];
  private readonly controller = new TrendLineController();

  public stepSetSignals(bars: Bars, state: StrategyState): void {
    state.trendLines ??= {};

    if (bars.lengthAtIndex === 1) {
      const trendLine: TrendLine = createTrendLine(0);
      state.trendLines.confirmedTrendLines = [trendLine];
      bars.trendLines.set(0, [trendLine]);
      return;
    }

    this.incomingConfirmedCounts.push(state.trendLines.confirmedTrendLines.length);
    this.incomingChartCounts.push(bars.trendLines.get(0)?.length ?? 0);
    this.controller.stepTrendLineBreakthroughs(bars, state.trendLines, false);
  }
}

function createTrendLine(endIndex: number): TrendLine {
  return {
    function: new LinearFunction(0, 10, endIndex, 10 + endIndex),
    startIndex: 0,
    endIndex,
    length: endIndex,
    slope: Slope.Ascending,
    position: TrendLinePosition.Below,
  };
}

function createTickPaths(seed: number, barCount: number): number[][] {
  let randomState: number = seed;
  let price: number = 100;
  const tickPaths: number[][] = [];

  const random = (): number => {
    randomState = (randomState * 16807) % 2147483647;
    return randomState / 2147483647;
  };

  const roundToGrid = (value: number): number => Math.round(value * 4) / 4;

  for (let barIndex = 0; barIndex < barCount; barIndex++) {
    const ticks: number[] = [roundToGrid(price)];
    const tickCount: number = 1 + Math.floor(random() * 5);

    for (let tick = 0; tick < tickCount; tick++) {
      price = Math.max(1, price + (random() - 0.5) * 3);
      ticks.push(roundToGrid(price));
    }

    tickPaths.push(ticks);
  }

  return tickPaths;
}

function createBarFromTicks(ticks: number[], barIndex: number): any {
  const prices: BarPrices = { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! };
  return { openTime: barIndex * 60_000, prices, volume: 100, fundingRate: 0 };
}

function getTrendLineKey(trendLine: TrendLine): string {
  return `${trendLine.startIndex}:${trendLine.endIndex}:${trendLine.position}`;
}

function getOriginKeys(bars: Bars, i: number): string[] {
  return (bars.rsiDivergences.get(i)?.originTrendLines ?? []).map(getTrendLineKey);
}

function getChartLineEndPrices(bars: Bars): Map<string, number> {
  const trendLines: TrendLine[] = bars.getIndices().flatMap((i) => bars.trendLines.get(i) ?? []);
  return new Map(trendLines.map((trendLine) => [getTrendLineKey(trendLine), trendLine.function.getY(trendLine.endIndex)]));
}

function getIndicators(bars: Bars, i: number): unknown[] {
  const indicators: NumberColumn[] = [
    bars.rsis,
    bars.averageGains,
    bars.averageLosses,
    bars.macdLines,
    bars.macdSignals,
    bars.macdHistograms,
    bars.upperBollingerBands,
    bars.middleBollingerBands,
    bars.lowerBollingerBands,
    bars.atrs,
    ...bars.emas.values(),
    ...bars.smas.values(),
  ];

  const calculatedIndicators: NumberColumn[] = indicators.filter((column) => column.has(i));
  return calculatedIndicators.map((column) => ({ name: column.name, period: column.period, value: column.at(i) }));
}

function getText(bars: Bars): string {
  const usedColumns: NumberColumn[] = bars.numberColumns.filter((column) => column.getValues().some(Number.isFinite));
  const numberTexts: string[] = usedColumns.map((column) => `${column.name} ${column.period}: ${column.getValues()}`);
  const objects: unknown[] = bars.objectColumns.map((column) => bars.getIndices().map((i) => column.get(i)));
  return JSON.stringify([numberTexts.sort(), objects]);
}

function getBacktest(bars: Bars, i: number): unknown {
  return structuredClone({
    signals: bars.getSignals(i),
    profitWithCosts: bars.profitsWithCosts.at(i),
    profitWithoutCosts: bars.profitsWithoutCosts.at(i),
    activePositionSize: bars.activePositionSizes.at(i),
  });
}

function getCosts(bars: Bars, i: number): number {
  return bars.profitsWithoutCosts.at(i) - bars.profitsWithCosts.at(i);
}

class InspectableLifecycle {
  public constructor(
    private readonly lifecycle: LiveWorkerLifecycle,
    public readonly bars: Bars,
  ) {}

  public addCompletedBars(completedBars: any[]): Promise<void> {
    return this.lifecycle.addCompletedBars(createBars(completedBars));
  }

  public getNextOpenTime(): number {
    return this.lifecycle.getNextOpenTime();
  }

  public hasMissingBarsBefore(time: number): boolean {
    return this.lifecycle.hasMissingBarsBefore(time);
  }

  public getChangedBars(): Bars | undefined {
    const encodedChangedBars: Uint8Array | undefined = this.lifecycle.getEncodedChangedBars();
    return encodedChangedBars && decodeBars(encodedChangedBars);
  }

  public async processPriceTick(price: number, time: number = this.getActiveBarTime()): Promise<number> {
    await this.lifecycle.processPriceTick({ price, time });
    return this.bars.index;
  }

  public finalizeBar(fundingRate: number = 0): number | undefined {
    if (!this.lifecycle.getCompletedBarFundingTimeRange()) return undefined;
    this.lifecycle.finalizeBar(fundingRate);
    return this.bars.index;
  }

  private isObserving(): boolean {
    return (this.lifecycle as any).observedPrices !== undefined;
  }

  private getActiveBarTime(): number {
    const lastOpenTime: number = this.bars.openTimes.at(this.bars.index);
    return this.isObserving() ? lastOpenTime : lastOpenTime + 60_000;
  }
}

function createLifecycle(
  strategyInstance: any,
  backtesterInstance: any,
  strategyParams: StrategyParams = {},
  bars: Bars = createBars(),
): InspectableLifecycle {
  return new InspectableLifecycle(new LiveWorkerLifecycle(bars, strategyInstance, backtesterInstance, strategyParams, 0), bars);
}

describe('live worker lifecycle', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retains cumulative discoveries while replacing each tick price and deduplicating signals', async () => {
    const strategy = new CumulativeStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    const firstBarIndex: number = await lifecycle.processPriceTick(11);
    expect(backtester.calls.at(-1)?.prices).toEqual(createPrices(11));

    bars.addSignal(
      createSignal({
        uniqueIdentifier: 'backtester-exit',
        signal: Signal.StopLoss,
        price: 9,
      }),
    );

    const secondBarIndex: number = await lifecycle.processPriceTick(12);

    expect(secondBarIndex).toBe(firstBarIndex);
    expect(backtester.calls.at(-1)?.prices).toEqual(createPrices(12));
    expect(bars.openTimes.at(secondBarIndex)).toBe(60_000);
    expect(bars.candlestickPatterns.get(secondBarIndex)).toEqual({ hammer: true, doji: true });
    expect(bars.rsiDivergences.get(secondBarIndex)?.regular).toBe(2);
    expect(bars.rsiDivergences.get(secondBarIndex)?.originTrendLines).toHaveLength(2);
    expect(bars.trendLineBreakthroughs.get(secondBarIndex)).toHaveLength(2);
    expect(bars.getSignals(secondBarIndex).map((s) => s.uniqueIdentifier)).toEqual(['"one-entry"', '"backtester-exit"']);
    expect(bars.getSignals(secondBarIndex)[0].price).toBe(11);
    expect(backtester.calls.at(-1)?.signalIdentifiers).toEqual(['"one-entry"', '"backtester-exit"']);
    expect(bars.openTimes.at(firstBarIndex)).toBe(bars.openTimes.at(secondBarIndex));
  });

  it.each([{ initialTicks: [] }, { initialTicks: [102] }])(
    'detects and retains a new RSI divergence after initial ticks $initialTicks',
    async ({ initialTicks }) => {
      const lifecycle: InspectableLifecycle = createLifecycle(new RsiDivergence(), new Backtester(), {
        minLength: 5,
        maxLength: 5,
        minStrength: 0.01,
        stopLoss: 0.1,
      });

      const { bars } = lifecycle;

      const history: any[] = [120, 100, 110, 108, 107, 105].map((price, i) => createBarRow(i * 60_000, price));
      await lifecycle.addCompletedBars(history);

      for (const i of bars.getIndices()) {
        expect(bars.rsiDivergences.get(i)).toBeUndefined();
        expect(bars.getSignals(i)).toEqual([]);
      }

      for (const price of initialTicks) {
        const activeBarIndex: number = await lifecycle.processPriceTick(price);
        expect(bars.rsiDivergences.get(activeBarIndex)).toBeUndefined();
        expect(bars.getSignals(activeBarIndex)).toEqual([]);
        expect(bars.activePositionSizes.at(activeBarIndex)).toBe(0);
      }

      const discoveredBarIndex: number = await lifecycle.processPriceTick(99);
      const divergence = bars.rsiDivergences.get(discoveredBarIndex);
      expect(divergence?.regular).toBeGreaterThan(0);
      expect(divergence?.originTrendLines).toHaveLength(1);
      expect(divergence?.originTrendLines[0]).toMatchObject({ startIndex: 1, endIndex: 6, position: TrendLinePosition.Below });
      expect(bars.trendLines.get(1)).toContain(divergence?.originTrendLines[0]);
      const strength: number = divergence!.regular!;
      expect(bars.getSignals(discoveredBarIndex)).toHaveLength(1);
      expect(bars.getSignals(discoveredBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: strength, price: 99 });
      expect(bars.activePositionSizes.at(discoveredBarIndex)).toBeCloseTo(strength);

      for (const price of [99, 102, 101]) {
        const activeBarIndex: number = await lifecycle.processPriceTick(price);
        expect(bars.rsiDivergences.get(activeBarIndex)).toBe(divergence);
        expect(bars.rsiDivergences.get(activeBarIndex)?.regular).toBe(strength);
        expect(bars.rsiDivergences.get(activeBarIndex)?.originTrendLines).toHaveLength(1);
        expect(bars.trendLines.get(1)).toContain(divergence?.originTrendLines[0]);
        expect(bars.getSignals(activeBarIndex)).toHaveLength(1);
        expect(bars.getSignals(activeBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: strength, price: 99 });
        expect(bars.activePositionSizes.at(activeBarIndex)).toBeCloseTo((strength * price) / 99);
      }

      const stoppedBarIndex: number = await lifecycle.processPriceTick(90);
      expect(bars.getSignals(stoppedBarIndex).map((s) => s.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
      expect(bars.activePositionSizes.at(stoppedBarIndex)).toBe(0);

      const replacement: TrendLine | undefined = bars.trendLines
        .get(1)
        ?.find((line) => line.endIndex === 6 && line.position === TrendLinePosition.Below);

      expect(replacement).toBeDefined();
      expect(replacement).not.toBe(divergence?.originTrendLines[0]);
      expect(replacement?.function.getY(6)).toBeCloseTo(90);
      expect(divergence?.originTrendLines[0].function.getY(6)).toBeCloseTo(99);

      const reboundedBarIndex: number = await lifecycle.processPriceTick(102);
      expect(bars.rsiDivergences.get(reboundedBarIndex)).toBe(divergence);
      expect(bars.rsiDivergences.get(reboundedBarIndex)?.regular).toBe(strength);
      expect(bars.rsiDivergences.get(reboundedBarIndex)?.originTrendLines).toHaveLength(1);
      expect(divergence?.originTrendLines[0].function.getY(6)).toBeCloseTo(99);
      expect(bars.trendLines.get(1)).toContain(replacement);
      expect(replacement?.function.getY(6)).toBeCloseTo(90);
      expect(bars.getSignals(reboundedBarIndex).map((s) => s.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
      expect(bars.activePositionSizes.at(reboundedBarIndex)).toBe(0);
    },
  );

  it.each(Array.from({ length: 20 }, (_, i) => i + 1))(
    'finds every backtested RSI divergence and its trend line live for seed %s',
    async (seed) => {
      const PARAMS = { minLength: 5, maxLength: 30, minStrength: 0.1, stopLoss: 0.1 };
      const WARMUP_BAR_COUNT: number = 40;
      const tickPaths: number[][] = createTickPaths(seed, 300);
      const backtestStrategy = new RsiDivergence();
      const backtestState: StrategyState = {};
      const backtestBars: Bars = createBars(tickPaths.map(createBarFromTicks));
      backtestBars.restart();
      while (backtestBars.next()) backtestStrategy.stepSetSignals(backtestBars, backtestState, PARAMS);

      const lifecycle: InspectableLifecycle = createLifecycle(new RsiDivergence(), new RecordingBacktester(), PARAMS);
      const { bars: liveBars } = lifecycle;
      await lifecycle.addCompletedBars(tickPaths.slice(0, WARMUP_BAR_COUNT).map(createBarFromTicks));
      const now = jest.spyOn(clock, 'now');

      for (let barIndex = WARMUP_BAR_COUNT; barIndex < tickPaths.length; barIndex++) {
        for (const tick of tickPaths[barIndex]) await lifecycle.processPriceTick(tick);
        now.mockReturnValue((barIndex + 1) * 60_000);
        expect(lifecycle.finalizeBar()).toBe(barIndex);
      }

      const liveLineEndPrices: Map<string, number> = getChartLineEndPrices(liveBars);
      const backtestLineEndPrices: Map<string, number> = getChartLineEndPrices(backtestBars);
      let backtestDivergenceCount: number = 0;

      for (let barIndex = WARMUP_BAR_COUNT; barIndex < tickPaths.length; barIndex++) {
        expect(liveBars.getPrices(barIndex)).toEqual(backtestBars.getPrices(barIndex));
        expect(getOriginKeys(liveBars, barIndex)).toEqual(expect.arrayContaining(getOriginKeys(backtestBars, barIndex)));
        backtestDivergenceCount += getOriginKeys(backtestBars, barIndex).length;
      }

      expect(backtestDivergenceCount).toBeGreaterThan(0);

      backtestLineEndPrices.forEach((endPrice, lineKey) => {
        const startIndex: number = Number(lineKey.split(':')[0]);
        if (startIndex >= WARMUP_BAR_COUNT) expect(liveLineEndPrices.get(lineKey)).toBeCloseTo(endPrice, 9);
      });

      liveLineEndPrices.forEach((_, lineKey) => {
        const endIndex: number = Number(lineKey.split(':')[1]);
        if (endIndex < liveBars.lengthAtIndex - 1) expect(getOriginKeys(liveBars, endIndex)).toContain(lineKey);
      });
    },
  );

  it('deduplicates retained strategy signals before the real backtester enters positions', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new DuplicateBuyStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    await lifecycle.processPriceTick(101);
    const secondBarIndex: number = await lifecycle.processPriceTick(102);

    expect(bars.getSignals(secondBarIndex)).toHaveLength(1);
    expect(bars.getSignals(secondBarIndex)[0].price).toBe(101);
    expect(bars.activePositionSizes.at(secondBarIndex)).toBeCloseTo(102 / 101);
  });

  it('deduplicates retained strategy signals when the strategy completes', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new CompletingDuplicateBuyStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    await lifecycle.processPriceTick(101);
    const completedBarIndex: number = await lifecycle.processPriceTick(102);

    expect(bars.getSignals(completedBarIndex)).toHaveLength(1);
    expect(bars.getSignals(completedBarIndex)[0].price).toBe(101);
    expect(bars.activePositionSizes.at(completedBarIndex)).toBeCloseTo(102 / 101);
  });

  it('keeps a retained ExitAll from exiting the position entered after it on a later tick', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new ReentryStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    await lifecycle.processPriceTick(101);
    const secondBarIndex: number = await lifecycle.processPriceTick(102);

    expect(bars.getSignals(secondBarIndex).map((s) => s.signal)).toEqual([Signal.Exit, Signal.Buy]);
    expect(bars.getSignals(secondBarIndex)[0].entrySignalReferences).toEqual([]);
    expect(bars.activePositionSizes.at(secondBarIndex)).toBeCloseTo(102 / 101);
  });

  it('carries a position across ticks and never enters its retained entry again after it exits', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new TrailingEntryStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    const entryBarIndex: number = await lifecycle.processPriceTick(110);
    expect(bars.activePositionSizes.at(entryBarIndex)).toBe(1);

    const trailedBarIndex: number = await lifecycle.processPriceTick(130);
    expect(bars.activePositionSizes.at(trailedBarIndex)).toBeCloseTo(1.181818);

    const stoppedBarIndex: number = await lifecycle.processPriceTick(100);
    expect(bars.getSignals(stoppedBarIndex).map((s) => s.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
    expect(bars.activePositionSizes.at(stoppedBarIndex)).toBe(0);

    const reboundedBarIndex: number = await lifecycle.processPriceTick(120);
    expect(bars.getSignals(reboundedBarIndex).map((s) => s.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
    expect(bars.activePositionSizes.at(reboundedBarIndex)).toBe(0);
    expect(bars.profitsWithCosts.at(reboundedBarIndex)).toBeCloseTo(-0.090909);
  });

  it('stops a completed production strategy while continuing its position on later ticks', async () => {
    const strategy = new MeanReversion();
    const stepSetSignals = jest.spyOn(strategy, 'stepSetSignals');

    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new Backtester(), {
      startStreak: 0,
      threshold: 0.05,
      profitBasedTrailingStopLoss: 0.5,
    });

    const { bars } = lifecycle;

    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    const completedBarIndex: number = await lifecycle.processPriceTick(70);
    const strategyCallsAtCompletion: number = stepSetSignals.mock.calls.length;

    expect(bars.getSignals(completedBarIndex).map((s) => s.signal)).toContain(Signal.Buy);
    expect(bars.getSignals(completedBarIndex).find((s) => s.signal === Signal.Buy)?.uniqueIdentifier).toBeUndefined();
    expect(bars.activePositionSizes.at(completedBarIndex)).toBe(1);

    const continuedBarIndex: number = await lifecycle.processPriceTick(95);

    expect(continuedBarIndex).toBe(completedBarIndex);
    expect(bars.closePrices.at(continuedBarIndex)).toBe(95);
    expect(bars.getSignals(continuedBarIndex).find((s) => s.signal === Signal.Buy)?.price).toBe(70);
    expect(bars.activePositionSizes.at(continuedBarIndex)).toBeCloseTo(95 / 70);
    expect(stepSetSignals).toHaveBeenCalledTimes(strategyCallsAtCompletion);
  });

  it.each<{
    name: string;
    Strategy: typeof Ema | typeof Rsi | typeof Macd;
    params: StrategyParams;
    prices: number[];
    signalPrice: number;
    signal: Signal;
    close: number;
    nextPrice: number;
  }>([
    {
      name: 'EMA',
      Strategy: Ema,
      params: { periodEntry: 1, periodExit: 2 },
      prices: [100, 102, 104],
      signalPrice: 101,
      signal: Signal.Sell,
      close: 110,
      nextPrice: 109,
    },
    {
      name: 'RSI',
      Strategy: Rsi,
      params: { length: 2 },
      prices: [100, 102, 101],
      signalPrice: 90,
      signal: Signal.Buy,
      close: 110,
      nextPrice: 109,
    },
    {
      name: 'MACD',
      Strategy: Macd,
      params: { fast: 1, slow: 2, signal: 2 },
      prices: [100, 100, 100, 103, 109],
      signalPrice: 115,
      signal: Signal.Sell,
      close: 120,
      nextPrice: 121,
    },
  ])(
    'corrects the frozen $name baseline on the next bar without replaying trades',
    async ({ Strategy, params, prices, signalPrice, signal, close, nextPrice }) => {
      const strategy = new Strategy();
      const stepSetSignals = jest.spyOn(strategy, 'stepSetSignals');
      const backtester = new Backtester();
      const stepBacktester = jest.spyOn(backtester, 'stepCalcBacktestPerformance');
      const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester, params);
      const { bars } = lifecycle;
      await lifecycle.addCompletedBars(prices.map((price, i) => createBarRow(i * 60_000, price)));

      const completedBarIndex: number = await lifecycle.processPriceTick(signalPrice);
      expect(bars.getSignals(completedBarIndex)).toContainEqual(expect.objectContaining({ signal, price: signalPrice }));
      expect(stepSetSignals.mock.calls.at(-1)![1].barDone).toBe(true);
      const frozenIndicators: unknown[] = getIndicators(bars, completedBarIndex);
      const strategyCalls: number = stepSetSignals.mock.calls.length;

      await lifecycle.processPriceTick(close);
      expect(stepSetSignals).toHaveBeenCalledTimes(strategyCalls);
      expect(getIndicators(bars, completedBarIndex)).toEqual(frozenIndicators);
      const completedBacktest = getBacktest(bars, completedBarIndex);
      const backtesterCalls: number = stepBacktester.mock.calls.length;

      jest.spyOn(clock, 'now').mockReturnValue(bars.openTimes.at(completedBarIndex) + 60_000);
      expect(lifecycle.finalizeBar()).toBe(completedBarIndex);
      expect(bars.closePrices.at(completedBarIndex)).toBe(close);
      expect(getIndicators(bars, completedBarIndex)).toEqual(frozenIndicators);
      expect(stepSetSignals).toHaveBeenCalledTimes(strategyCalls);
      expect(stepBacktester).toHaveBeenCalledTimes(backtesterCalls);

      const nextBarIndex: number = await lifecycle.processPriceTick(nextPrice);
      expect(stepSetSignals).toHaveBeenCalledTimes(strategyCalls + 1);
      expect(stepBacktester).toHaveBeenCalledTimes(backtesterCalls + 1);
      expect(getBacktest(bars, completedBarIndex)).toEqual(completedBacktest);
      expect(getIndicators(bars, completedBarIndex)).not.toEqual(frozenIndicators);

      const historicalStrategy = new Strategy();
      const historicalState: StrategyState = {};
      const historicalBars: Bars = createBars([...prices, close, nextPrice].map((price, i) => createBarRow(i * 60_000, price)));
      historicalBars.restart();

      while (historicalBars.next()) {
        historicalState.barDone = false;
        historicalStrategy.stepSetSignals(historicalBars, historicalState, params);
      }

      expect(getIndicators(bars, completedBarIndex)).toEqual(getIndicators(historicalBars, completedBarIndex));
      expect(getIndicators(bars, nextBarIndex)).toEqual(getIndicators(historicalBars, nextBarIndex));
    },
  );

  it('keeps mean-reversion buys and their size progression to once per bar', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new MeanReversion(), new Backtester(), {
      startStreak: 0,
      threshold: 0.05,
      profitBasedTrailingStopLoss: 0.5,
    });

    const { bars } = lifecycle;

    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    const boughtBarIndex: number = await lifecycle.processPriceTick(70);
    expect(bars.getSignals(boughtBarIndex)).toHaveLength(1);
    expect(bars.getSignals(boughtBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: 1, price: 70 });
    expect(bars.activePositionSizes.at(boughtBarIndex)).toBe(1);

    for (const price of [70, 65, 60]) {
      const activeBarIndex: number = await lifecycle.processPriceTick(price);
      expect(bars.getSignals(activeBarIndex)).toHaveLength(1);
      expect(bars.getSignals(activeBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: 1, price: 70 });
      expect(bars.activePositionSizes.at(activeBarIndex)).toBeCloseTo(price / 70);
    }

    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBe(boughtBarIndex);

    const nextBuyBarIndex: number = await lifecycle.processPriceTick(60);
    expect(bars.getSignals(nextBuyBarIndex)).toHaveLength(1);
    expect(bars.getSignals(nextBuyBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: 2, price: 60 });
    expect(bars.activePositionSizes.at(nextBuyBarIndex)).toBeCloseTo(60 / 70 + 2);

    for (const price of [60, 55, 50]) {
      const activeBarIndex: number = await lifecycle.processPriceTick(price);
      expect(bars.getSignals(activeBarIndex)).toHaveLength(1);
      expect(bars.getSignals(activeBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: 2, price: 60 });
      expect(bars.activePositionSizes.at(activeBarIndex)).toBeCloseTo(price / 70 + (2 * price) / 60);
    }
  });

  it('prioritizes the mean-reversion trailing exit when the same drop also triggers a buy', async () => {
    const strategy = new MeanReversion();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new Backtester(), strategy.defaultParams);
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100), createBarRow(60_000, 70), createBarRow(120_000, 100)]);

    const exitBarIndex: number = await lifecycle.processPriceTick(59);
    expect(bars.getSignals(exitBarIndex)).toMatchObject([{ signal: Signal.Exit, price: 59 }]);
    expect(bars.activePositionSizes.at(exitBarIndex)).toBe(0);
  });

  it.each([false, true])('retains the mean-reversion trailing peak and exits once (new bar before drop: %s)', async (newBarBeforeDrop) => {
    const now = jest.spyOn(clock, 'now').mockReturnValue(120_000);

    const lifecycle: InspectableLifecycle = createLifecycle(new MeanReversion(), new Backtester(), {
      startStreak: 0,
      threshold: 0.05,
      profitBasedTrailingStopLoss: 0.5,
    });

    const { bars } = lifecycle;

    await lifecycle.addCompletedBars([createBarRow(0, 100), createBarRow(60_000, 70)]);

    for (const price of [78, 82, 81, 100, 99, 86]) {
      const activeBarIndex: number = await lifecycle.processPriceTick(price);
      expect(bars.getSignals(activeBarIndex)).toEqual([]);
      expect(bars.activePositionSizes.at(activeBarIndex)).toBeCloseTo(price / 70);
    }

    if (newBarBeforeDrop) {
      now.mockReturnValue(180_000);
      expect(bars.getPrices(lifecycle.finalizeBar()!)).toEqual({ open: 78, high: 100, low: 78, close: 86 });
    }

    const exitBarIndex: number = await lifecycle.processPriceTick(84);
    expect(bars.getSignals(exitBarIndex)).toHaveLength(1);
    expect(bars.getSignals(exitBarIndex)[0]).toMatchObject({ signal: Signal.Exit, price: 84 });
    expect(bars.activePositionSizes.at(exitBarIndex)).toBe(0);
    expect(bars.profitsWithCosts.at(exitBarIndex)).toBeCloseTo(0.2);

    for (const price of [84, 60, 100]) {
      const activeBarIndex: number = await lifecycle.processPriceTick(price);
      expect(bars.getSignals(activeBarIndex)).toHaveLength(1);
      expect(bars.getSignals(activeBarIndex)[0]).toMatchObject({ signal: Signal.Exit, price: 84 });
      expect(bars.activePositionSizes.at(activeBarIndex)).toBe(0);
      expect(bars.profitsWithCosts.at(activeBarIndex)).toBeCloseTo(0.2);
    }

    now.mockReturnValue(bars.openTimes.at(exitBarIndex) + 60_000);
    expect(lifecycle.finalizeBar()).toBe(exitBarIndex);

    const restartedBarIndex: number = await lifecycle.processPriceTick(60);
    expect(bars.getSignals(restartedBarIndex)).toHaveLength(1);
    expect(bars.getSignals(restartedBarIndex)[0]).toMatchObject({ signal: Signal.Buy, size: 1, price: 60 });
    expect(bars.activePositionSizes.at(restartedBarIndex)).toBe(1);
  });

  it('keeps a retained stop-loss applied after a later tick moves away from its trigger', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new StopLossStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    const triggeredBarIndex: number = await lifecycle.processPriceTick(89);
    const reboundedBarIndex: number = await lifecycle.processPriceTick(100);

    expect(bars.getSignals(triggeredBarIndex).map((s) => s.signal)).toEqual([Signal.StopLoss]);
    expect(bars.getSignals(triggeredBarIndex)[0]).not.toHaveProperty('uniqueIdentifier');
    expect(bars.activePositionSizes.at(triggeredBarIndex)).toBe(0);
    expect(bars.getSignals(reboundedBarIndex).map((s) => s.signal)).toEqual([Signal.StopLoss]);
    expect(bars.getSignals(reboundedBarIndex)[0]).toEqual(bars.getSignals(triggeredBarIndex)[0]);
    expect(bars.activePositionSizes.at(reboundedBarIndex)).toBe(0);
  });

  it('charges the funding of a completed bar in the next bar to a position that was active at its start but exited during it', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new StopLossStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    await lifecycle.processPriceTick(89);
    await lifecycle.processPriceTick(100);
    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    const completedBarIndex: number = lifecycle.finalizeBar(0.01)!;
    await lifecycle.processPriceTick(95);
    const nextBarIndex: number = await lifecycle.processPriceTick(96);

    expect(bars.fundingRates.at(completedBarIndex)).toBe(0.01);
    expect(getCosts(bars, completedBarIndex)).toBe(0);
    expect(getCosts(bars, nextBarIndex)).toBeCloseTo(0.01 * 0.89, 10);
  });

  it('scales volatility-based exits by the observed range of the completed bar', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new VolatilityEntryStrategy(), new Backtester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 100)]);

    for (const price of [100, 120, 80, 100]) await lifecycle.processPriceTick(price);
    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    lifecycle.finalizeBar();
    await lifecycle.processPriceTick(100);
    const dippedBarIndex: number = await lifecycle.processPriceTick(70);

    expect(bars.getSignals(dippedBarIndex).map((s) => s.signal)).toEqual([Signal.Buy]);
    expect(bars.activePositionSizes.at(dippedBarIndex)).toBeCloseTo(0.7);
  });

  it('shares the bars, objects of earlier bars, and strategy state across ticks and bar boundaries', async () => {
    const strategy = new BarReferenceStrategy();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    const activeBarIndex: number = await lifecycle.processPriceTick(11);
    expect(await lifecycle.processPriceTick(12)).toBe(activeBarIndex);
    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBe(activeBarIndex);
    await lifecycle.processPriceTick(13);

    expect(strategy.referencesMatched).toBe(true);
    expect(strategy.bars).toBe(bars);
    expect(getOpenTimes(bars)).toEqual([0, 60_000, 120_000]);
    expect(bars.pivotPoints.get(0)?.space).toBe(3);
  });

  it('keeps a retained trend-line breakthrough retired after a later tick rebounds', async () => {
    const strategy = new RetainedBreakthroughStrategy();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    const crossedBarIndex: number = await lifecycle.processPriceTick(11);
    const reboundedBarIndex: number = await lifecycle.processPriceTick(9);

    expect(bars.trendLineBreakthroughs.get(crossedBarIndex)).toHaveLength(1);
    expect(bars.trendLineBreakthroughs.get(reboundedBarIndex)).toHaveLength(1);

    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    lifecycle.finalizeBar();
    await lifecycle.processPriceTick(9);

    expect(strategy.incomingConfirmedCounts).toEqual([1, 1, 0]);
    expect(strategy.incomingOriginBreakThroughIndexes).toEqual([undefined, 1, 1]);
    expect(strategy.newBreakthroughCounts).toEqual([1, 0, 0]);
  });

  it('accumulates confirmed trend lines between active ticks', async () => {
    const strategy = new AccumulatingConfirmedTrendLineStrategy();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    await lifecycle.processPriceTick(11);
    await lifecycle.processPriceTick(12);

    expect(strategy.incomingConfirmedCounts).toEqual([0, 1]);
    expect(strategy.incomingChartCounts).toEqual([0, 1]);
    expect(strategy.retainedReferencesMatched).toEqual([true]);
  });

  it.each([
    { prices: [11, 9], remainingTrendLineCount: 0, incomingSlopes: [Infinity, expect.closeTo(1 / 11, 10)] },
    {
      prices: [9, 11, 9],
      remainingTrendLineCount: 0,
      incomingSlopes: [Infinity, expect.closeTo(-1 / 11, 10), expect.closeTo(-1 / 11, 10)],
    },
    { prices: [9], remainingTrendLineCount: 1, incomingSlopes: [Infinity] },
  ])('carries the trend-line state across ticks $prices', async ({ prices, remainingTrendLineCount, incomingSlopes }) => {
    const controller = new TrendLineController();
    const pendingCounts: number[] = [];
    const confirmedCounts: number[] = [];
    const candidateSlopes: number[] = [];

    const strategy = {
      stepSetSignals(bars: Bars, state: StrategyState): void {
        if (bars.lengthAtIndex < 11) return;

        if (bars.lengthAtIndex === 11) {
          state.trendLines = {
            candidateTrendLines: [{ startIndex: 0, minSlopeBelow: Infinity, maxSlopeAbove: -Infinity }],
            pendingTrendLines: [
              {
                function: new LinearFunction(0, 10, 10, 10),
                startIndex: 0,
                endIndex: 10,
                length: 10,
                slope: Slope.Descending,
                position: TrendLinePosition.Above,
              },
            ],
            confirmedTrendLines: [],
          };

          return;
        }

        candidateSlopes.push(state.trendLines.candidateTrendLines[0].minSlopeBelow);
        controller.stepTrendLines(bars, state.trendLines, 40, 200, true, true);
        pendingCounts.push(state.trendLines.pendingTrendLines.length);
        confirmedCounts.push(state.trendLines.confirmedTrendLines.length);
      },
    };

    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    await lifecycle.addCompletedBars(Array.from({ length: 11 }, (_, i) => createBarRow(i * 60_000, 10)));

    for (const price of prices) await lifecycle.processPriceTick(price);

    expect(pendingCounts.at(-1)).toBe(remainingTrendLineCount);
    expect(confirmedCounts).toEqual(prices.map(() => 0));
    expect(candidateSlopes).toEqual(incomingSlopes);

    jest.spyOn(clock, 'now').mockReturnValue(720_000);
    lifecycle.finalizeBar();
    await lifecycle.processPriceTick(9);

    expect(pendingCounts.at(-1)).toBe(remainingTrendLineCount);
    expect(confirmedCounts.at(-1)).toBe(0);

    jest.spyOn(clock, 'now').mockReturnValue(780_000);
    lifecycle.finalizeBar();
    await lifecycle.processPriceTick(9);

    expect(pendingCounts.at(-1)).toBe(0);
    expect(confirmedCounts.at(-1)).toBe(remainingTrendLineCount);
  });

  it('keeps an expired trend line removed between active ticks', async () => {
    const strategy = new ExpiringTrendLineStrategy();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    await lifecycle.processPriceTick(10);
    await lifecycle.processPriceTick(11);

    expect(strategy.incomingConfirmedCounts).toEqual([1, 0]);
    expect(strategy.incomingChartCounts).toEqual([1, 0]);
  });

  it('carries strategy state until completion and continues backtester ticks until the bar completes', async () => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    await lifecycle.processPriceTick(12);
    const frozenBarIndex: number = await lifecycle.processPriceTick(13);
    const strategyCallsAtFreeze: number = strategy.calls;
    const backtesterCallsAtFreeze: number = backtester.calls.length;
    const continuedBarIndex: number = await lifecycle.processPriceTick(14);

    expect(continuedBarIndex).toBe(frozenBarIndex);
    expect(bars.closePrices.at(continuedBarIndex)).toBe(14);
    expect(bars.emas.get(1)!.at(continuedBarIndex)).toBe(13);
    expect(bars.getSignals(continuedBarIndex)[0].price).toBe(13);
    expect(strategy.calls).toBe(strategyCallsAtFreeze);
    expect(strategy.incomingMarkers).toEqual([0, 12]);
    expect(backtester.calls).toHaveLength(backtesterCallsAtFreeze + 1);

    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    const finalizedBarIndex: number | undefined = lifecycle.finalizeBar();

    expect(strategy.calls).toBe(strategyCallsAtFreeze);
    expect(backtester.calls).toHaveLength(backtesterCallsAtFreeze + 1);
    expect(finalizedBarIndex).toBe(continuedBarIndex);
    expect(bars.openTimes.at(continuedBarIndex)).toBe(60_000);
    expect(bars.getPrices(continuedBarIndex)).toEqual({ open: 12, high: 14, low: 12, close: 14 });
    expect(bars.volumes.at(continuedBarIndex)).toBe(0);

    const nextBarIndex: number = await lifecycle.processPriceTick(20);
    expect(bars.openTimes.at(nextBarIndex)).toBe(120_000);
    expect(strategy.incomingBarDone.at(-1)).toBe(false);
    expect(strategy.incomingMarkers.at(-1)).toBe(13);
    expect(backtester.calls.at(-1)?.incomingProfit).toBe(49);

    await lifecycle.processPriceTick(21);
    expect(strategy.incomingMarkers).toEqual([0, 12, 13, 20]);
  });

  it('runs both engines on each tick price alone, records the observed range, and starts a fresh range for the next bar', async () => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);
    const OBSERVED_PRICES: number[] = [11, 16, 8, 12];

    for (const price of OBSERVED_PRICES) {
      expect(await lifecycle.processPriceTick(price)).toBe(1);
      expect(strategy.prices.at(-1)).toEqual(createPrices(price));
      expect(backtester.calls.at(-1)?.prices).toEqual(createPrices(price));
    }

    const callsBeforeRefresh: number = backtester.calls.length;
    const strategyCalls: number = strategy.calls;
    const now = jest.spyOn(clock, 'now').mockReturnValue(119_999);
    expect(lifecycle.finalizeBar()).toBeUndefined();
    expect(backtester.calls).toHaveLength(callsBeforeRefresh);

    now.mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBe(1);
    expect(bars.getPrices(1)).toEqual({ open: 11, high: 16, low: 8, close: 12 });
    expect(backtester.calls).toHaveLength(callsBeforeRefresh);
    expect(strategy.calls).toBe(strategyCalls);
    expect(lifecycle.finalizeBar()).toBeUndefined();

    const nextBarIndex: number = await lifecycle.processPriceTick(40);
    expect(bars.openTimes.at(nextBarIndex)).toBe(120_000);
    expect(strategy.incomingMarkers.at(-1)).toBe(12);
    expect(strategy.incomingBarDone.at(-1)).toBe(false);
    now.mockReturnValue(180_000);
    expect(lifecycle.finalizeBar()).toBe(nextBarIndex);
    expect(bars.getPrices(nextBarIndex)).toEqual(createPrices(40));
  });

  it.each([11, 13])('finalizes a single tick at price %s without replaying either engine', async (price) => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);
    const activeBarIndex: number = await lifecycle.processPriceTick(price);
    const strategyCalls: number = strategy.calls;
    const backtesterCalls: number = backtester.calls.length;
    const now = jest.spyOn(clock, 'now').mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBe(activeBarIndex);
    expect(strategy.calls).toBe(strategyCalls);
    expect(backtester.calls).toHaveLength(backtesterCalls);
    expect(bars.openTimes.at(activeBarIndex)).toBe(60_000);
    expect(bars.getPrices(activeBarIndex)).toEqual(createPrices(price));
    expect(bars.profitsWithCosts.at(activeBarIndex)).toBe(10 + price);
    expect(bars.getSignals(activeBarIndex)).toHaveLength(price === 13 ? 1 : 0);

    now.mockReturnValue(180_000);
    expect(lifecycle.finalizeBar()).toBeUndefined();
  });

  it('finalizes only an observed bar after its timeframe has physically completed', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new DuplicateBuyStrategy(), new RecordingBacktester());
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);
    const now = jest.spyOn(clock, 'now');

    now.mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBeUndefined();
    await lifecycle.processPriceTick(11);
    now.mockReturnValue(119_999);
    expect(lifecycle.finalizeBar()).toBeUndefined();
    now.mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBeDefined();
  });

  it('reports every bar once, then only bars whose content changed, including earlier bars', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new EarlierBarWriterStrategy(), new RecordingBacktester());
    await lifecycle.addCompletedBars([createBarRow(0, 10), createBarRow(60_000, 11)]);

    const getChangedOpenTimes = (): number[] | undefined => {
      const changedBars: Bars | undefined = lifecycle.getChangedBars();
      return changedBars && getOpenTimes(changedBars);
    };

    expect(getChangedOpenTimes()).toEqual([0, 60_000]);
    expect(lifecycle.getChangedBars()).toBeUndefined();

    await lifecycle.processPriceTick(12);
    expect(getChangedOpenTimes()).toEqual([120_000]);

    await lifecycle.processPriceTick(13);
    expect(getChangedOpenTimes()).toEqual([0, 120_000]);

    await lifecycle.processPriceTick(14);
    expect(getChangedOpenTimes()).toEqual([0, 120_000]);
    expect(lifecycle.getChangedBars()).toBeUndefined();
  });

  it('skips a price that repeats the last price of the active bar, but not the first price of a new bar', async () => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);

    await lifecycle.processPriceTick(12);
    await lifecycle.processPriceTick(12);
    expect(strategy.calls).toBe(1);
    expect(backtester.calls).toHaveLength(2);

    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    lifecycle.finalizeBar();
    await lifecycle.processPriceTick(12);
    expect(strategy.calls).toBe(2);
    expect(backtester.calls).toHaveLength(3);
  });

  it('ignores a price whose trade belongs to a completed bar and leaves gaps without bars', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), new RecordingBacktester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10), createBarRow(60_000, 11)]);

    await lifecycle.processPriceTick(12, 30_000);
    await lifecycle.processPriceTick(12, 119_999);
    expect(bars.lengthAtIndex).toBe(2);
    expect(bars.closePrices.at(1)).toBe(11);

    const openedBarIndex: number = await lifecycle.processPriceTick(15, 300_500);
    expect(bars.lengthAtIndex).toBe(3);
    expect(bars.openTimes.at(openedBarIndex)).toBe(300_000);

    await lifecycle.processPriceTick(16, 240_000);
    expect(bars.closePrices.at(openedBarIndex)).toBe(15);
  });

  it('ignores a price of a later bar until the clock completes the active bar', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), new RecordingBacktester());
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);
    const now = jest.spyOn(clock, 'now').mockReturnValue(119_000);

    const activeBarIndex: number = await lifecycle.processPriceTick(11, 60_000);
    await lifecycle.processPriceTick(12, 120_000);
    expect(bars.index).toBe(activeBarIndex);
    expect(bars.closePrices.at(activeBarIndex)).toBe(11);

    now.mockReturnValue(120_000);
    lifecycle.finalizeBar();
    expect(bars.openTimes.at(await lifecycle.processPriceTick(12, 120_000))).toBe(120_000);
  });

  it('adds missing bars as completed bars after the completed active bar and before the next price', async () => {
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), backtester);
    const { bars } = lifecycle;
    await lifecycle.addCompletedBars([createBarRow(0, 10)]);
    const now = jest.spyOn(clock, 'now').mockReturnValue(119_000);
    const activeBarIndex: number = await lifecycle.processPriceTick(11, 60_000);

    now.mockReturnValue(240_000);
    lifecycle.finalizeBar();
    expect(lifecycle.getNextOpenTime()).toBe(120_000);
    expect(lifecycle.hasMissingBarsBefore(179_999)).toBe(false);
    expect(lifecycle.hasMissingBarsBefore(180_000)).toBe(true);
    await lifecycle.addCompletedBars([createBarRow(120_000, 12), createBarRow(180_000, 14)]);
    await lifecycle.processPriceTick(15, 240_000);

    expect(getOpenTimes(bars)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
    expect(activeBarIndex).toBe(1);
    expect(bars.closePrices.at(activeBarIndex)).toBe(11);
    expect(backtester.calls.map((call) => call.openTime)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
  });

  it.each([
    [Exchange.Binance, Timeframe._1Week, Date.UTC(2026, 10, 30), Date.UTC(2026, 11, 10), Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 14)],
    [Exchange.Binance, Timeframe._1Month, Date.UTC(2026, 0, 1), Date.UTC(2026, 1, 15), Date.UTC(2026, 1, 1), Date.UTC(2026, 2, 1)],
    [
      Exchange.Alpaca,
      Timeframe._1Day,
      Date.UTC(2026, 2, 6, 5),
      Date.UTC(2026, 2, 9, 14),
      Date.UTC(2026, 2, 9, 4),
      Date.UTC(2026, 2, 10, 4),
    ],
    [
      Exchange.Alpaca,
      Timeframe._1Day,
      Date.UTC(2026, 9, 30, 4),
      Date.UTC(2026, 10, 2, 15),
      Date.UTC(2026, 10, 2, 5),
      Date.UTC(2026, 10, 3, 5),
    ],
    [
      Exchange.Alpaca,
      Timeframe._1Week,
      Date.UTC(2026, 2, 2, 5),
      Date.UTC(2026, 2, 10, 14),
      Date.UTC(2026, 2, 9, 4),
      Date.UTC(2026, 2, 16, 4),
    ],
    [
      Exchange.Alpaca,
      Timeframe._1Week,
      Date.UTC(2026, 9, 26, 4),
      Date.UTC(2026, 10, 3, 15),
      Date.UTC(2026, 10, 2, 5),
      Date.UTC(2026, 10, 9, 5),
    ],
    [
      Exchange.Alpaca,
      Timeframe._1Month,
      Date.UTC(2026, 1, 1, 5),
      Date.UTC(2026, 2, 16, 14),
      Date.UTC(2026, 2, 1, 5),
      Date.UTC(2026, 3, 1, 4),
    ],
  ])(
    'opens and completes a %s %s bar when the exchange does',
    async (exchange, timeframe, completedOpenTime, tickTime, openTime, closeTime) => {
      const bars: Bars = createBars([], { exchange, symbol: 'BTCUSDT' }, timeframe);
      const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), new RecordingBacktester(), {}, bars);
      await lifecycle.addCompletedBars([createBarRow(completedOpenTime, 10)]);
      const now = jest.spyOn(clock, 'now');

      expect(bars.openTimes.at(await lifecycle.processPriceTick(11, tickTime))).toBe(openTime);

      now.mockReturnValue(closeTime - 1);
      expect(lifecycle.finalizeBar()).toBeUndefined();
      now.mockReturnValue(closeTime);
      expect(lifecycle.finalizeBar()).toBeDefined();
    },
  );

  it.each([
    ['ema', () => new Ema(), { periodEntry: 5, periodExit: 8 }],
    ['trendLine', () => new TrendLineBreakthrough(), { percentOfProfit: 0.5 }],
    ['rsiDivergence', () => new RsiDivergence(), { minLength: 5, maxLength: 30, minStrength: 0.1, stopLoss: 0.1 }],
    ['marketStructure', () => new MarketStructure(), { space: 3 }],
    ['candlestickPatterns', () => new CandlestickPatterns(), { minScore: 1 }],
  ])('keeps a copy built only from reported bars equal to the observed live bars for %s', async (_name, createStrategy, params) => {
    const tickPaths: number[][] = createTickPaths(3, 200);
    const lifecycle: InspectableLifecycle = createLifecycle(createStrategy(), new Backtester(), params);
    await lifecycle.addCompletedBars(tickPaths.slice(0, 40).map(createBarFromTicks));
    const { bars } = lifecycle;
    let copy: Bars = createBars();
    const now = jest.spyOn(clock, 'now');
    let earlierBarUpdates: number = 0;

    const applyChangedBars = (observedTicks?: number[]): void => {
      const changedBars: Bars = lifecycle.getChangedBars() ?? createBars();
      const knownOpenTimes: number[] = getOpenTimes(copy);
      const lastOpenTime: number = bars.openTimes.at(bars.index);
      const changedOpenTimes: number[] = getOpenTimes(changedBars);
      earlierBarUpdates += changedOpenTimes.filter((openTime) => openTime !== lastOpenTime && knownOpenTimes.includes(openTime)).length;
      copy = copy.merge(changedBars);

      expect(getText(copy)).toBe(getText(bars));
      if (observedTicks) expect(copy.getPrices(copy.index)).toEqual(createBarFromTicks(observedTicks, 0).prices);
    };

    applyChangedBars();

    for (let barIndex = 40; barIndex < tickPaths.length; barIndex++) {
      const ticks: number[] = tickPaths[barIndex];
      now.mockReturnValue(barIndex * 60_000);

      for (let tickIndex = 0; tickIndex < ticks.length; tickIndex++) {
        await lifecycle.processPriceTick(ticks[tickIndex]);
        applyChangedBars(ticks.slice(0, tickIndex + 1));
      }

      now.mockReturnValue((barIndex + 1) * 60_000);
      lifecycle.finalizeBar();
      applyChangedBars();
    }

    expect(earlierBarUpdates).toBeGreaterThan(0);
  });
});
