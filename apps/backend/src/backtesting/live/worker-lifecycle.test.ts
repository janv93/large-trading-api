import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  Bar,
  Exchange,
  LinearFunction,
  PivotPointSide,
  Signal,
  Slope,
  StrategyParams,
  Timeframe,
  TrendLine,
  TrendLinePosition,
  getPeriodValue,
} from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import { createSignal } from '@utils';
import clock from '@clock';
import TrendLineController from '../../patterns/trend-line/trend-line';
import CandlestickPatterns from '../../strategies/candlestick-patterns';
import Ema from '../../strategies/ema';
import Macd from '../../strategies/macd';
import MarketStructure from '../../strategies/market-structure';
import MeanReversion from '../../strategies/mean-reversion';
import Rsi from '../../strategies/rsi';
import RsiDivergence from '../../strategies/rsi-divergence';
import TrendLineBreakthrough from '../../strategies/trend-line';
import Backtester from '../backtester/backtester';
import LiveWorkerLifecycle from './worker-lifecycle';

class RecordingBacktester {
  public readonly calls: any[] = [];

  public stepCalcBacktestPerformance(bars: Bar[], state: BacktesterState): void {
    const bar: Bar = bars.at(-1)!;

    this.calls.push({
      openTime: bar.times.open,
      incomingProfit: state.profitWithCosts ?? 0,
      signalIdentifiers: bar.backtest.signals.map((signal) => signal.uniqueIdentifier),
    });

    state.profitWithCosts = (state.profitWithCosts ?? 0) + bar.prices.close;
    bar.backtest.profitWithCosts = state.profitWithCosts;
  }
}

class CumulativeStrategy {
  public activeCalls = 0;

  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    if (bars.length === 1) return;

    this.activeCalls++;
    const bar: Bar = bars.at(-1)!;
    const price: number = bar.prices.close;
    const pattern = this.activeCalls === 1 ? { hammer: true } : { doji: true };
    const previousDivergence = bar.indicators?.rsiDivergence;
    const previousBreakthroughs = bar.chart?.trendLineBreakthroughs ?? [];

    bar.candlestickPatterns = { ...bar.candlestickPatterns, ...pattern };

    bar.indicators = {
      rsiDivergence: {
        regular: (previousDivergence?.regular ?? 0) + 1,
        originTrendLines: [...(previousDivergence?.originTrendLines ?? []), createTrendLine(this.activeCalls)],
      },
    };
    bar.chart = {
      trendLineBreakthroughs: [...previousBreakthroughs, createTrendLine(this.activeCalls)],
    };
    bar.backtest.signals.push(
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
  public calls = 0;

  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    const bar: Bar = bars.at(-1)!;

    if (bars.length === 1) {
      state.marker = 0;
      return;
    }

    this.calls++;
    this.incomingBarDone.push(state.barDone);
    this.incomingMarkers.push(state.marker);
    state.marker = bar.prices.close;

    if (bar.prices.close === 13) {
      bar.indicators = { ema: [{ period: 1, value: bar.prices.close }] };

      bar.backtest.signals.push({
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
      });

      state.barDone = true;
    }
  }
}

class EarlierBarWriterStrategy {
  public stepSetSignals(bars: Bar[]): void {
    const price: number = bars.at(-1)!.prices.close;
    if (price === 13) bars[0].indicators = { sma: [{ period: 2, value: price }] };
    if (price === 14) bars[0].indicators = undefined;
  }
}

class DuplicateBuyStrategy {
  public stepSetSignals(bars: Bar[]): void {
    if (bars.length === 1) return;
    const bar: Bar = bars.at(-1)!;

    bar.backtest.signals.push(
      createSignal({
        uniqueIdentifier: Signal.Buy,
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
      }),
    );
  }
}

class CompletingDuplicateBuyStrategy {
  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    if (bars.length === 1) return;
    const bar: Bar = bars.at(-1)!;

    bar.backtest.signals.push(
      createSignal({
        uniqueIdentifier: Signal.Buy,
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
      }),
    );

    if (bar.prices.close === 102) state.barDone = true;
  }
}

class ReentryStrategy {
  public stepSetSignals(bars: Bar[]): void {
    if (bars.length === 1) return;
    const bar: Bar = bars.at(-1)!;

    bar.backtest.signals.push(
      createSignal({ uniqueIdentifier: Signal.ExitAll, signal: Signal.ExitAll, price: bar.prices.close }),
      createSignal({ uniqueIdentifier: Signal.Buy, signal: Signal.Buy, size: 1, price: bar.prices.close }),
    );
  }
}

class TrailingEntryStrategy {
  public stepSetSignals(bars: Bar[]): void {
    if (bars.length === 1) return;
    const bar: Bar = bars.at(-1)!;

    bar.backtest.signals.push(
      createSignal({
        uniqueIdentifier: 'trailing-entry',
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
        positionExitTrigger: { tSl: { stopLoss: 0.1 } },
      }),
    );
  }
}

class StopLossStrategy {
  public stepSetSignals(bars: Bar[]): void {
    if (bars.length !== 1) return;

    const bar: Bar = bars[0];

    bar.backtest.signals.push(
      createSignal({
        uniqueIdentifier: 'stop-loss-entry',
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
        positionExitTrigger: { tpSl: { takeProfit: 0.2, stopLoss: 0.1 } },
      }),
    );
  }
}

class VolatilityEntryStrategy {
  public stepSetSignals(bars: Bar[]): void {
    if (bars.length !== 3) return;
    const bar: Bar = bars.at(-1)!;

    bar.backtest.signals.push(
      createSignal({
        uniqueIdentifier: 'volatility-entry',
        signal: Signal.Buy,
        size: 1,
        price: bar.prices.close,
        positionExitTrigger: { tpSl: { takeProfit: 1, stopLoss: 1, asVolatilityFactor: true } },
      }),
    );
  }
}

class BarReferenceStrategy {
  public referencesMatched = true;
  public bars?: Bar[];
  public state?: StrategyState;

  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    if (bars.length === 1) {
      this.bars = bars;
      this.state = state;
      state.reference = bars[0];
      return;
    }

    this.referencesMatched &&= state.reference === bars[0] && this.bars === bars && this.state === state;
    state.reference.chart = { pivotPoint: { space: bars.length, side: PivotPointSide.High } };
  }
}

class RetainedBreakthroughStrategy {
  public readonly incomingConfirmedCounts: number[] = [];
  public readonly incomingOriginBreakThroughIndexes: (number | undefined)[] = [];
  public readonly newBreakthroughCounts: number[] = [];
  private readonly controller = new TrendLineController();

  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    state.trendLines ??= {};

    if (bars.length === 1) {
      const trendLine: TrendLine = {
        function: new LinearFunction(0, 10),
        startIndex: 0,
        endIndex: 0,
        length: 2,
        slope: Slope.Ascending,
        position: TrendLinePosition.Above,
      };

      state.trendLines.confirmedTrendLines = [trendLine];
      bars[0].chart = { trendLines: [trendLine] };
      return;
    }

    this.incomingConfirmedCounts.push(state.trendLines.confirmedTrendLines.length);
    this.incomingOriginBreakThroughIndexes.push(bars[0].chart?.trendLines?.[0]?.breakThroughIndex);
    const breakthroughs: TrendLine[] = this.controller.stepTrendLineBreakthroughs(bars, state.trendLines, false);
    this.newBreakthroughCounts.push(breakthroughs.length);
  }
}

class AccumulatingConfirmedTrendLineStrategy {
  public readonly incomingConfirmedCounts: number[] = [];
  public readonly incomingChartCounts: number[] = [];
  public readonly retainedReferencesMatched: boolean[] = [];

  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    state.trendLines ??= {};
    state.trendLines.confirmedTrendLines ??= [];
    if (bars.length === 1) return;

    this.incomingConfirmedCounts.push(state.trendLines.confirmedTrendLines.length);
    this.incomingChartCounts.push(bars[0].chart?.trendLines?.length ?? 0);

    if (state.trendLines.confirmedTrendLines.length > 0) {
      this.retainedReferencesMatched.push(state.trendLines.confirmedTrendLines[0] === bars[0].chart?.trendLines?.[0]);
    }

    if (state.trendLines.confirmedTrendLines.length > 0) return;

    const trendLine: TrendLine = createTrendLine(bars.length - 1);
    state.trendLines.confirmedTrendLines.push(trendLine);
    bars[trendLine.startIndex].chart ??= {};
    bars[trendLine.startIndex].chart!.trendLines = [trendLine];
  }
}

class ExpiringTrendLineStrategy {
  public readonly incomingConfirmedCounts: number[] = [];
  public readonly incomingChartCounts: number[] = [];
  private readonly controller = new TrendLineController();

  public stepSetSignals(bars: Bar[], state: StrategyState): void {
    state.trendLines ??= {};

    if (bars.length === 1) {
      const trendLine: TrendLine = createTrendLine(0);
      state.trendLines.confirmedTrendLines = [trendLine];
      bars[0].chart = { trendLines: [trendLine] };
      return;
    }

    this.incomingConfirmedCounts.push(state.trendLines.confirmedTrendLines.length);
    this.incomingChartCounts.push(bars[0].chart?.trendLines?.length ?? 0);
    this.controller.stepTrendLineBreakthroughs(bars, state.trendLines, false);
  }
}

function createBar(openTime: number, price: number): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: openTime },
    prices: { open: price, high: price, low: price, close: price },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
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

function createBarFromTicks(ticks: number[], barIndex: number): Bar {
  const bar: Bar = createBar(barIndex * 60_000, ticks[0]);
  bar.prices = { open: ticks[0], high: Math.max(...ticks), low: Math.min(...ticks), close: ticks.at(-1)! };
  return bar;
}

function getTrendLineKey(trendLine: TrendLine): string {
  return `${trendLine.startIndex}:${trendLine.endIndex}:${trendLine.position}`;
}

function getOriginKeys(bar: Bar): string[] {
  return (bar.indicators?.rsiDivergence?.originTrendLines ?? []).map(getTrendLineKey);
}

function getChartLineEndPrices(bars: Bar[]): Map<string, number> {
  const endPrices = new Map<string, number>();

  for (const bar of bars) {
    for (const trendLine of bar.chart?.trendLines ?? []) {
      endPrices.set(getTrendLineKey(trendLine), trendLine.function.getY(trendLine.endIndex));
    }
  }

  return endPrices;
}

class InspectableLifecycle {
  public constructor(private readonly lifecycle: LiveWorkerLifecycle) {}

  public get bars(): Bar[] {
    return (this.lifecycle as any).bars;
  }

  public addCompletedBars(bars: Bar[]): Promise<void> {
    return this.lifecycle.addCompletedBars(bars);
  }

  public getNextOpenTime(): number {
    return this.lifecycle.getNextOpenTime();
  }

  public hasMissingBarsBefore(time: number): boolean {
    return this.lifecycle.hasMissingBarsBefore(time);
  }

  public getChangedBars(): Bar[] {
    return this.lifecycle.getChangedBars();
  }

  public async processPriceTick(price: number, time: number = this.getActiveBarTime()): Promise<Bar> {
    await this.lifecycle.processPriceTick({ price, time });
    return this.bars.at(-1)!;
  }

  public finalizeBar(fundingRate: number = 0): Bar | undefined {
    const completedBar: Bar | undefined = this.lifecycle.getCompletedBarFundingTimeRange() ? this.bars.at(-1) : undefined;
    if (completedBar) this.lifecycle.finalizeBar(fundingRate);
    return completedBar;
  }

  private isObserving(): boolean {
    return (this.lifecycle as any).observedPrices !== undefined;
  }

  private getActiveBarTime(): number {
    return this.isObserving() ? this.bars.at(-1)!.times.open : this.bars.at(-1)!.times.open + 60_000;
  }
}

function createLifecycle(strategyInstance: any, backtesterInstance: any, strategyParams: any = {}): InspectableLifecycle {
  return new InspectableLifecycle(
    new LiveWorkerLifecycle({
      strategyInstance,
      backtesterInstance,
      strategyParams,
      commission: 0,
    }),
  );
}

describe('live worker lifecycle', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retains cumulative discoveries while replacing each tick price and deduplicating signals', async () => {
    const strategy = new CumulativeStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    await lifecycle.addCompletedBars([createBar(0, 10)]);

    const firstBar: Bar = await lifecycle.processPriceTick(11);
    expect(firstBar.prices).toEqual({ open: 11, high: 11, low: 11, close: 11 });

    firstBar.backtest.signals.push(
      createSignal({
        uniqueIdentifier: 'backtester-exit',
        signal: Signal.StopLoss,
        price: 9,
      }),
    );

    const secondBar: Bar = await lifecycle.processPriceTick(12);

    expect(secondBar).toBe(firstBar);
    expect(secondBar.prices).toEqual({ open: 12, high: 12, low: 12, close: 12 });
    expect(secondBar.times.open).toBe(60_000);
    expect(secondBar.candlestickPatterns).toEqual({ hammer: true, doji: true });
    expect(secondBar.indicators?.rsiDivergence?.regular).toBe(2);
    expect(secondBar.indicators?.rsiDivergence?.originTrendLines).toHaveLength(2);
    expect(secondBar.chart?.trendLineBreakthroughs).toHaveLength(2);
    expect(secondBar.backtest.signals.map((signal) => signal.uniqueIdentifier)).toEqual(['"one-entry"', '"backtester-exit"']);
    expect(secondBar.backtest.signals[0].price).toBe(11);
    expect(backtester.calls.at(-1)?.signalIdentifiers).toEqual(['"one-entry"', '"backtester-exit"']);
    expect(firstBar.times.open).toBe(secondBar.times.open);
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

      const history: Bar[] = [120, 100, 110, 108, 107, 105].map((price, index) => createBar(index * 60_000, price));
      await lifecycle.addCompletedBars(history);

      for (const bar of history) {
        expect(bar.indicators?.rsiDivergence).toBeUndefined();
        expect(bar.backtest.signals).toEqual([]);
      }

      for (const price of initialTicks) {
        const activeBar: Bar = await lifecycle.processPriceTick(price);
        expect(activeBar.indicators?.rsiDivergence).toBeUndefined();
        expect(activeBar.backtest.signals).toEqual([]);
        expect(activeBar.backtest.activePositionSize).toBe(0);
      }

      const discoveredBar: Bar = await lifecycle.processPriceTick(99);
      const divergence = discoveredBar.indicators?.rsiDivergence;
      expect(divergence?.regular).toBeGreaterThan(0);
      expect(divergence?.originTrendLines).toHaveLength(1);
      expect(divergence?.originTrendLines[0]).toMatchObject({ startIndex: 1, endIndex: 6, position: TrendLinePosition.Below });
      expect(history[1].chart?.trendLines).toContain(divergence?.originTrendLines[0]);
      const strength: number = divergence!.regular!;
      expect(discoveredBar.backtest.signals).toHaveLength(1);
      expect(discoveredBar.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: strength, price: 99 });
      expect(discoveredBar.backtest.activePositionSize).toBeCloseTo(strength);

      for (const price of [99, 102, 101]) {
        const activeBar: Bar = await lifecycle.processPriceTick(price);
        expect(activeBar.indicators?.rsiDivergence).toBe(divergence);
        expect(activeBar.indicators?.rsiDivergence?.regular).toBe(strength);
        expect(activeBar.indicators?.rsiDivergence?.originTrendLines).toHaveLength(1);
        expect(history[1].chart?.trendLines).toContain(divergence?.originTrendLines[0]);
        expect(activeBar.backtest.signals).toHaveLength(1);
        expect(activeBar.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: strength, price: 99 });
        expect(activeBar.backtest.activePositionSize).toBeCloseTo((strength * price) / 99);
      }

      const stoppedBar: Bar = await lifecycle.processPriceTick(90);
      expect(stoppedBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
      expect(stoppedBar.backtest.activePositionSize).toBe(0);

      const replacement: TrendLine | undefined = history[1].chart?.trendLines?.find(
        (line) => line.endIndex === 6 && line.position === TrendLinePosition.Below,
      );

      expect(replacement).toBeDefined();
      expect(replacement).not.toBe(divergence?.originTrendLines[0]);
      expect(replacement?.function.getY(6)).toBeCloseTo(90);
      expect(divergence?.originTrendLines[0].function.getY(6)).toBeCloseTo(99);

      const reboundedBar: Bar = await lifecycle.processPriceTick(102);
      expect(reboundedBar.indicators?.rsiDivergence).toBe(divergence);
      expect(reboundedBar.indicators?.rsiDivergence?.regular).toBe(strength);
      expect(reboundedBar.indicators?.rsiDivergence?.originTrendLines).toHaveLength(1);
      expect(divergence?.originTrendLines[0].function.getY(6)).toBeCloseTo(99);
      expect(history[1].chart?.trendLines).toContain(replacement);
      expect(replacement?.function.getY(6)).toBeCloseTo(90);
      expect(reboundedBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
      expect(reboundedBar.backtest.activePositionSize).toBe(0);
    },
  );

  it.each(Array.from({ length: 20 }, (_, index) => index + 1))(
    'finds every backtested RSI divergence and its trend line live for seed %s',
    async (seed) => {
      const params = { minLength: 5, maxLength: 30, minStrength: 0.1, stopLoss: 0.1 };
      const warmupBarCount: number = 40;
      const tickPaths: number[][] = createTickPaths(seed, 300);
      const backtestStrategy = new RsiDivergence();
      const backtestState: StrategyState = {};
      const backtestBars: Bar[] = [];

      tickPaths.forEach((ticks, barIndex) => {
        backtestBars.push(createBarFromTicks(ticks, barIndex));
        backtestStrategy.stepSetSignals(backtestBars, backtestState, params);
      });

      const liveBars: Bar[] = tickPaths.slice(0, warmupBarCount).map(createBarFromTicks);
      const lifecycle: InspectableLifecycle = createLifecycle(new RsiDivergence(), new RecordingBacktester(), params);
      await lifecycle.addCompletedBars([...liveBars]);
      const now = jest.spyOn(clock, 'now');

      for (let barIndex = warmupBarCount; barIndex < tickPaths.length; barIndex++) {
        for (const tick of tickPaths[barIndex]) await lifecycle.processPriceTick(tick);
        now.mockReturnValue((barIndex + 1) * 60_000);
        liveBars.push(lifecycle.finalizeBar()!);
      }

      const liveLineEndPrices: Map<string, number> = getChartLineEndPrices(liveBars);
      const backtestLineEndPrices: Map<string, number> = getChartLineEndPrices(backtestBars);
      let backtestDivergenceCount: number = 0;

      for (let barIndex = warmupBarCount; barIndex < tickPaths.length; barIndex++) {
        expect(liveBars[barIndex].prices).toEqual(backtestBars[barIndex].prices);
        expect(getOriginKeys(liveBars[barIndex])).toEqual(expect.arrayContaining(getOriginKeys(backtestBars[barIndex])));
        backtestDivergenceCount += getOriginKeys(backtestBars[barIndex]).length;
      }

      expect(backtestDivergenceCount).toBeGreaterThan(0);

      [...backtestLineEndPrices]
        .filter(([lineKey]) => Number(lineKey.split(':')[0]) >= warmupBarCount)
        .forEach(([lineKey, endPrice]) => expect(liveLineEndPrices.get(lineKey)).toBeCloseTo(endPrice, 9));

      liveLineEndPrices.forEach((_, lineKey) => {
        const endIndex: number = Number(lineKey.split(':')[1]);
        if (endIndex < liveBars.length - 1) expect(getOriginKeys(liveBars[endIndex])).toContain(lineKey);
      });
    },
  );

  it('deduplicates retained strategy signals before the real backtester enters positions', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new DuplicateBuyStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    await lifecycle.processPriceTick(101);
    const secondBar: Bar = await lifecycle.processPriceTick(102);

    expect(secondBar.backtest.signals).toHaveLength(1);
    expect(secondBar.backtest.signals[0].price).toBe(101);
    expect(secondBar.backtest.activePositionSize).toBeCloseTo(102 / 101);
  });

  it('deduplicates retained strategy signals when the strategy completes', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new CompletingDuplicateBuyStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    await lifecycle.processPriceTick(101);
    const completedBar: Bar = await lifecycle.processPriceTick(102);

    expect(completedBar.backtest.signals).toHaveLength(1);
    expect(completedBar.backtest.signals[0].price).toBe(101);
    expect(completedBar.backtest.activePositionSize).toBeCloseTo(102 / 101);
  });

  it('keeps a retained ExitAll from exiting the position entered after it on a later tick', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new ReentryStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    await lifecycle.processPriceTick(101);
    const secondBar: Bar = await lifecycle.processPriceTick(102);

    expect(secondBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Exit, Signal.Buy]);
    expect(secondBar.backtest.signals[0].entrySignalReferences).toEqual([]);
    expect(secondBar.backtest.activePositionSize).toBeCloseTo(102 / 101);
  });

  it('carries a position across ticks and never enters its retained entry again after it exits', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new TrailingEntryStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    const entryBar: Bar = await lifecycle.processPriceTick(110);
    expect(entryBar.backtest.activePositionSize).toBe(1);

    const trailedBar: Bar = await lifecycle.processPriceTick(130);
    expect(trailedBar.backtest.activePositionSize).toBeCloseTo(1.181818);

    const stoppedBar: Bar = await lifecycle.processPriceTick(100);
    expect(stoppedBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
    expect(stoppedBar.backtest.activePositionSize).toBe(0);

    const reboundedBar: Bar = await lifecycle.processPriceTick(120);
    expect(reboundedBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Buy, Signal.StopLoss]);
    expect(reboundedBar.backtest.activePositionSize).toBe(0);
    expect(reboundedBar.backtest.profitWithCosts).toBeCloseTo(-0.090909);
  });

  it('stops a completed production strategy while continuing its position on later ticks', async () => {
    const strategy = new MeanReversion();
    const stepSetSignals = jest.spyOn(strategy, 'stepSetSignals');

    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new Backtester(), {
      startStreak: 0,
      threshold: 0.05,
      profitBasedTrailingStopLoss: 0.5,
    });

    await lifecycle.addCompletedBars([createBar(0, 100)]);

    const completedBar: Bar = await lifecycle.processPriceTick(70);
    const strategyCallsAtCompletion: number = stepSetSignals.mock.calls.length;

    expect(completedBar.backtest.signals.map((signal) => signal.signal)).toContain(Signal.Buy);
    expect(completedBar.backtest.signals.find((signal) => signal.signal === Signal.Buy)?.uniqueIdentifier).toBeUndefined();
    expect(completedBar.backtest.activePositionSize).toBe(1);

    const continuedBar: Bar = await lifecycle.processPriceTick(95);

    expect(continuedBar).toBe(completedBar);
    expect(continuedBar.prices.close).toBe(95);
    expect(continuedBar.backtest.signals.find((signal) => signal.signal === Signal.Buy)?.price).toBe(70);
    expect(continuedBar.backtest.activePositionSize).toBeCloseTo(95 / 70);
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
      await lifecycle.addCompletedBars(prices.map((price, index) => createBar(index * 60_000, price)));

      const completedBar: Bar = await lifecycle.processPriceTick(signalPrice);
      expect(completedBar.backtest.signals).toContainEqual(expect.objectContaining({ signal, price: signalPrice }));
      expect(stepSetSignals.mock.calls.at(-1)![1].barDone).toBe(true);
      const frozenIndicators = structuredClone(completedBar.indicators);
      const strategyCalls: number = stepSetSignals.mock.calls.length;

      await lifecycle.processPriceTick(close);
      expect(stepSetSignals).toHaveBeenCalledTimes(strategyCalls);
      expect(completedBar.indicators).toEqual(frozenIndicators);
      const completedBacktest = structuredClone(completedBar.backtest);
      const backtesterCalls: number = stepBacktester.mock.calls.length;

      jest.spyOn(clock, 'now').mockReturnValue(completedBar.times.open + 60_000);
      expect(lifecycle.finalizeBar()).toBe(completedBar);
      expect(completedBar.prices.close).toBe(close);
      expect(completedBar.indicators).toEqual(frozenIndicators);
      expect(stepSetSignals).toHaveBeenCalledTimes(strategyCalls);
      expect(stepBacktester).toHaveBeenCalledTimes(backtesterCalls);

      const nextBar: Bar = await lifecycle.processPriceTick(nextPrice);
      expect(stepSetSignals).toHaveBeenCalledTimes(strategyCalls + 1);
      expect(stepBacktester).toHaveBeenCalledTimes(backtesterCalls + 1);
      expect(completedBar.backtest).toEqual(completedBacktest);
      expect(completedBar.indicators).not.toEqual(frozenIndicators);

      const historicalStrategy = new Strategy();
      const historicalState: StrategyState = {};
      const historicalBars: Bar[] = [];

      [...prices, close, nextPrice].forEach((price, index) => {
        historicalBars.push(createBar(index * 60_000, price));
        historicalState.barDone = false;
        historicalStrategy.stepSetSignals(historicalBars, historicalState, params);
      });

      expect(completedBar.indicators).toEqual(historicalBars.at(-2)!.indicators);
      expect(nextBar.indicators).toEqual(historicalBars.at(-1)!.indicators);
    },
  );

  it('keeps mean-reversion buys and their size progression to once per bar', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new MeanReversion(), new Backtester(), {
      startStreak: 0,
      threshold: 0.05,
      profitBasedTrailingStopLoss: 0.5,
    });

    await lifecycle.addCompletedBars([createBar(0, 100)]);

    const boughtBar: Bar = await lifecycle.processPriceTick(70);
    expect(boughtBar.backtest.signals).toHaveLength(1);
    expect(boughtBar.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: 1, price: 70 });
    expect(boughtBar.backtest.activePositionSize).toBe(1);

    for (const price of [70, 65, 60]) {
      const activeBar: Bar = await lifecycle.processPriceTick(price);
      expect(activeBar.backtest.signals).toHaveLength(1);
      expect(activeBar.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: 1, price: 70 });
      expect(activeBar.backtest.activePositionSize).toBeCloseTo(price / 70);
    }

    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBe(boughtBar);

    const nextBuy: Bar = await lifecycle.processPriceTick(60);
    expect(nextBuy.backtest.signals).toHaveLength(1);
    expect(nextBuy.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: 2, price: 60 });
    expect(nextBuy.backtest.activePositionSize).toBeCloseTo(60 / 70 + 2);

    for (const price of [60, 55, 50]) {
      const activeBar: Bar = await lifecycle.processPriceTick(price);
      expect(activeBar.backtest.signals).toHaveLength(1);
      expect(activeBar.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: 2, price: 60 });
      expect(activeBar.backtest.activePositionSize).toBeCloseTo(price / 70 + (2 * price) / 60);
    }
  });

  it('prioritizes the mean-reversion trailing exit when the same drop also triggers a buy', async () => {
    const strategy = new MeanReversion();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new Backtester(), strategy.defaultParams);
    await lifecycle.addCompletedBars([createBar(0, 100), createBar(60_000, 70), createBar(120_000, 100)]);

    const exitBar: Bar = await lifecycle.processPriceTick(59);
    expect(exitBar.backtest.signals).toMatchObject([{ signal: Signal.Exit, price: 59 }]);
    expect(exitBar.backtest.activePositionSize).toBe(0);
  });

  it.each([false, true])('retains the mean-reversion trailing peak and exits once (new bar before drop: %s)', async (newBarBeforeDrop) => {
    const now = jest.spyOn(clock, 'now').mockReturnValue(120_000);

    const lifecycle: InspectableLifecycle = createLifecycle(new MeanReversion(), new Backtester(), {
      startStreak: 0,
      threshold: 0.05,
      profitBasedTrailingStopLoss: 0.5,
    });

    await lifecycle.addCompletedBars([createBar(0, 100), createBar(60_000, 70)]);

    for (const price of [78, 82, 81, 100, 99, 86]) {
      const activeBar: Bar = await lifecycle.processPriceTick(price);
      expect(activeBar.backtest.signals).toEqual([]);
      expect(activeBar.backtest.activePositionSize).toBeCloseTo(price / 70);
    }

    if (newBarBeforeDrop) {
      now.mockReturnValue(180_000);
      expect(lifecycle.finalizeBar()?.prices).toEqual({ open: 78, high: 100, low: 78, close: 86 });
    }

    const exitBar: Bar = await lifecycle.processPriceTick(84);
    expect(exitBar.backtest.signals).toHaveLength(1);
    expect(exitBar.backtest.signals[0]).toMatchObject({ signal: Signal.Exit, price: 84 });
    expect(exitBar.backtest.activePositionSize).toBe(0);
    expect(exitBar.backtest.profitWithCosts).toBeCloseTo(0.2);

    for (const price of [84, 60, 100]) {
      const activeBar: Bar = await lifecycle.processPriceTick(price);
      expect(activeBar.backtest.signals).toHaveLength(1);
      expect(activeBar.backtest.signals[0]).toMatchObject({ signal: Signal.Exit, price: 84 });
      expect(activeBar.backtest.activePositionSize).toBe(0);
      expect(activeBar.backtest.profitWithCosts).toBeCloseTo(0.2);
    }

    now.mockReturnValue(exitBar.times.open + 60_000);
    expect(lifecycle.finalizeBar()).toBe(exitBar);

    const restartedBar: Bar = await lifecycle.processPriceTick(60);
    expect(restartedBar.backtest.signals).toHaveLength(1);
    expect(restartedBar.backtest.signals[0]).toMatchObject({ signal: Signal.Buy, size: 1, price: 60 });
    expect(restartedBar.backtest.activePositionSize).toBe(1);
  });

  it('keeps a retained stop-loss applied after a later tick moves away from its trigger', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new StopLossStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    const triggeredBar: Bar = await lifecycle.processPriceTick(89);
    const reboundedBar: Bar = await lifecycle.processPriceTick(100);

    expect(triggeredBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.StopLoss]);
    expect(triggeredBar.backtest.signals[0]).not.toHaveProperty('uniqueIdentifier');
    expect(triggeredBar.backtest.activePositionSize).toBe(0);
    expect(reboundedBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.StopLoss]);
    expect(reboundedBar.backtest.signals[0]).toEqual(triggeredBar.backtest.signals[0]);
    expect(reboundedBar.backtest.activePositionSize).toBe(0);
  });

  it('charges the funding of a completed bar in the next bar to a position that was active at its start but exited during it', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new StopLossStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    await lifecycle.processPriceTick(89);
    await lifecycle.processPriceTick(100);
    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    const completedBar: Bar = lifecycle.finalizeBar(0.01)!;
    await lifecycle.processPriceTick(95);
    const nextBar: Bar = await lifecycle.processPriceTick(96);

    expect(completedBar.fundingRate).toBe(0.01);
    expect(completedBar.backtest.profitWithoutCosts! - completedBar.backtest.profitWithCosts!).toBe(0);
    expect(nextBar.backtest.profitWithoutCosts! - nextBar.backtest.profitWithCosts!).toBeCloseTo(0.01 * 0.89, 10);
  });

  it('scales volatility-based exits by the observed range of the completed bar', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new VolatilityEntryStrategy(), new Backtester());
    await lifecycle.addCompletedBars([createBar(0, 100)]);

    for (const price of [100, 120, 80, 100]) await lifecycle.processPriceTick(price);
    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    lifecycle.finalizeBar();
    await lifecycle.processPriceTick(100);
    const dippedBar: Bar = await lifecycle.processPriceTick(70);

    expect(dippedBar.backtest.signals.map((signal) => signal.signal)).toEqual([Signal.Buy]);
    expect(dippedBar.backtest.activePositionSize).toBeCloseTo(0.7);
  });

  it('shares the bars array, earlier bars, and strategy state across ticks and bar boundaries', async () => {
    const strategy = new BarReferenceStrategy();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    const initialBar: Bar = createBar(0, 10);
    await lifecycle.addCompletedBars([initialBar]);

    const activeBar: Bar = await lifecycle.processPriceTick(11);
    expect(await lifecycle.processPriceTick(12)).toBe(activeBar);
    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    const finalizedBar: Bar | undefined = lifecycle.finalizeBar();
    const nextBar: Bar = await lifecycle.processPriceTick(13);

    expect(strategy.referencesMatched).toBe(true);
    expect(strategy.bars).toHaveLength(3);
    expect(strategy.bars?.[0]).toBe(initialBar);
    expect(strategy.bars?.[1]).toBe(finalizedBar);
    expect(strategy.bars?.[2]).toBe(nextBar);
    expect(finalizedBar).toBe(activeBar);
    expect(finalizedBar?.times.open).toBe(60_000);
    expect(initialBar.chart?.pivotPoint?.space).toBe(3);
  });

  it('keeps a retained trend-line breakthrough retired after a later tick rebounds', async () => {
    const strategy = new RetainedBreakthroughStrategy();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, new RecordingBacktester());
    await lifecycle.addCompletedBars([createBar(0, 10)]);

    const crossedBar: Bar = await lifecycle.processPriceTick(11);
    const reboundedBar: Bar = await lifecycle.processPriceTick(9);

    expect(crossedBar.chart?.trendLineBreakthroughs).toHaveLength(1);
    expect(reboundedBar.chart?.trendLineBreakthroughs).toHaveLength(1);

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
    await lifecycle.addCompletedBars([createBar(0, 10)]);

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
      stepSetSignals(bars: Bar[], state: StrategyState): void {
        if (bars.length < 11) return;

        if (bars.length === 11) {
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
    await lifecycle.addCompletedBars(Array.from({ length: 11 }, (_, index) => createBar(index * 60_000, 10)));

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
    await lifecycle.addCompletedBars([createBar(0, 10)]);

    await lifecycle.processPriceTick(10);
    await lifecycle.processPriceTick(11);

    expect(strategy.incomingConfirmedCounts).toEqual([1, 0]);
    expect(strategy.incomingChartCounts).toEqual([1, 0]);
  });

  it('carries strategy state until completion and continues backtester ticks until the bar completes', async () => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    await lifecycle.addCompletedBars([createBar(0, 10)]);

    await lifecycle.processPriceTick(12);
    const frozenBar: Bar = await lifecycle.processPriceTick(13);
    const strategyCallsAtFreeze: number = strategy.calls;
    const backtesterCallsAtFreeze: number = backtester.calls.length;
    const continuedBar: Bar = await lifecycle.processPriceTick(14);

    expect(continuedBar).toBe(frozenBar);
    expect(continuedBar.prices.close).toBe(14);
    expect(getPeriodValue(continuedBar.indicators?.ema, 1)).toBe(13);
    expect(continuedBar.backtest.signals[0].price).toBe(13);
    expect(strategy.calls).toBe(strategyCallsAtFreeze);
    expect(strategy.incomingMarkers).toEqual([0, 12]);
    expect(backtester.calls).toHaveLength(backtesterCallsAtFreeze + 1);

    jest.spyOn(clock, 'now').mockReturnValue(120_000);
    const finalizedBar: Bar | undefined = lifecycle.finalizeBar();

    expect(strategy.calls).toBe(strategyCallsAtFreeze);
    expect(backtester.calls).toHaveLength(backtesterCallsAtFreeze + 1);
    expect(finalizedBar).toBe(continuedBar);
    expect(continuedBar.times).toEqual({ open: 60_000 });
    expect(continuedBar.prices).toEqual({ open: 12, high: 14, low: 12, close: 14 });
    expect(continuedBar.volume).toBe(0);

    const nextBar: Bar = await lifecycle.processPriceTick(20);
    expect(nextBar.times.open).toBe(120_000);
    expect(strategy.incomingBarDone.at(-1)).toBe(false);
    expect(strategy.incomingMarkers.at(-1)).toBe(13);
    expect(backtester.calls.at(-1)?.incomingProfit).toBe(49);

    await lifecycle.processPriceTick(21);
    expect(strategy.incomingMarkers).toEqual([0, 12, 13, 20]);
  });

  it('records tick OHLC only when finalizing and starts a fresh range for the next bar', async () => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    await lifecycle.addCompletedBars([createBar(0, 10)]);
    const observedPrices: number[] = [11, 16, 8, 12];
    const activeBars: Bar[] = [];

    for (const price of observedPrices) {
      const activeBar: Bar = await lifecycle.processPriceTick(price);
      expect(activeBar.prices).toEqual({ open: price, high: price, low: price, close: price });
      activeBars.push(activeBar);
    }

    const callsBeforeRefresh: number = backtester.calls.length;
    const strategyCalls: number = strategy.calls;
    const now = jest.spyOn(clock, 'now').mockReturnValue(119_999);
    expect(lifecycle.finalizeBar()).toBeUndefined();
    expect(activeBars.at(-1)?.prices).toEqual({ open: 12, high: 12, low: 12, close: 12 });
    expect(backtester.calls).toHaveLength(callsBeforeRefresh);

    now.mockReturnValue(120_000);
    const finalizedBar: Bar = lifecycle.finalizeBar()!;
    expect(finalizedBar).toBe(activeBars.at(-1));
    expect(finalizedBar.prices).toEqual({ open: 11, high: 16, low: 8, close: 12 });
    expect(activeBars.every((activeBar) => activeBar === finalizedBar)).toBe(true);
    expect(backtester.calls).toHaveLength(callsBeforeRefresh);
    expect(strategy.calls).toBe(strategyCalls);
    expect(lifecycle.finalizeBar()).toBeUndefined();

    expect((await lifecycle.processPriceTick(40)).times.open).toBe(120_000);
    expect(strategy.incomingMarkers.at(-1)).toBe(12);
    expect(strategy.incomingBarDone.at(-1)).toBe(false);
    now.mockReturnValue(180_000);
    expect(lifecycle.finalizeBar()?.prices).toEqual({ open: 40, high: 40, low: 40, close: 40 });
  });

  it.each([11, 13])('finalizes a single tick at price %s without replaying either engine', async (price) => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    await lifecycle.addCompletedBars([createBar(0, 10)]);
    const activeBar: Bar = await lifecycle.processPriceTick(price);
    const strategyCalls: number = strategy.calls;
    const backtesterCalls: number = backtester.calls.length;
    const now = jest.spyOn(clock, 'now').mockReturnValue(120_000);
    expect(lifecycle.finalizeBar()).toBe(activeBar);
    expect(strategy.calls).toBe(strategyCalls);
    expect(backtester.calls).toHaveLength(backtesterCalls);
    expect(activeBar.times).toEqual({ open: 60_000 });
    expect(activeBar.prices).toEqual({ open: price, high: price, low: price, close: price });
    expect(activeBar.backtest.profitWithCosts).toBe(10 + price);
    expect(activeBar.backtest.signals).toHaveLength(price === 13 ? 1 : 0);

    now.mockReturnValue(180_000);
    expect(lifecycle.finalizeBar()).toBeUndefined();
  });

  it('finalizes only an observed bar after its timeframe has physically completed', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new DuplicateBuyStrategy(), new RecordingBacktester());
    await lifecycle.addCompletedBars([createBar(0, 10)]);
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
    await lifecycle.addCompletedBars([createBar(0, 10), createBar(60_000, 11)]);
    const openTimes = (bars: Bar[]): number[] => bars.map((bar) => bar.times.open);

    expect(openTimes(lifecycle.getChangedBars())).toEqual([0, 60_000]);
    expect(lifecycle.getChangedBars()).toEqual([]);

    await lifecycle.processPriceTick(12);
    expect(openTimes(lifecycle.getChangedBars())).toEqual([120_000]);

    await lifecycle.processPriceTick(13);
    expect(openTimes(lifecycle.getChangedBars())).toEqual([0, 120_000]);

    await lifecycle.processPriceTick(14);
    expect(openTimes(lifecycle.getChangedBars())).toEqual([0, 120_000]);
    expect(lifecycle.getChangedBars()).toEqual([]);
  });

  it('skips a price that repeats the last price of the active bar, but not the first price of a new bar', async () => {
    const strategy = new FreezingStrategy();
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(strategy, backtester);
    await lifecycle.addCompletedBars([createBar(0, 10)]);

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
    await lifecycle.addCompletedBars([createBar(0, 10), createBar(60_000, 11)]);

    await lifecycle.processPriceTick(12, 30_000);
    await lifecycle.processPriceTick(12, 119_999);
    expect(lifecycle.bars).toHaveLength(2);
    expect(lifecycle.bars[1].prices.close).toBe(11);

    const openedBar: Bar = await lifecycle.processPriceTick(15, 300_500);
    expect(lifecycle.bars).toHaveLength(3);
    expect(openedBar.times.open).toBe(300_000);

    await lifecycle.processPriceTick(16, 240_000);
    expect(openedBar.prices.close).toBe(15);
  });

  it('ignores a price of a later bar until the clock completes the active bar', async () => {
    const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), new RecordingBacktester());
    await lifecycle.addCompletedBars([createBar(0, 10)]);
    const now = jest.spyOn(clock, 'now').mockReturnValue(119_000);

    const activeBar: Bar = await lifecycle.processPriceTick(11, 60_000);
    await lifecycle.processPriceTick(12, 120_000);
    expect(lifecycle.bars.at(-1)).toBe(activeBar);
    expect(activeBar.prices.close).toBe(11);

    now.mockReturnValue(120_000);
    lifecycle.finalizeBar();
    expect((await lifecycle.processPriceTick(12, 120_000)).times.open).toBe(120_000);
  });

  it('adds missing bars as completed bars after the completed active bar and before the next price', async () => {
    const backtester = new RecordingBacktester();
    const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), backtester);
    await lifecycle.addCompletedBars([createBar(0, 10)]);
    const now = jest.spyOn(clock, 'now').mockReturnValue(119_000);
    const activeBar: Bar = await lifecycle.processPriceTick(11, 60_000);

    now.mockReturnValue(240_000);
    lifecycle.finalizeBar();
    expect(lifecycle.getNextOpenTime()).toBe(120_000);
    expect(lifecycle.hasMissingBarsBefore(179_999)).toBe(false);
    expect(lifecycle.hasMissingBarsBefore(180_000)).toBe(true);
    await lifecycle.addCompletedBars([createBar(120_000, 12), createBar(180_000, 14)]);
    await lifecycle.processPriceTick(15, 240_000);

    expect(lifecycle.bars.map((bar) => bar.times.open)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
    expect(lifecycle.bars[1]).toBe(activeBar);
    expect(activeBar.prices.close).toBe(11);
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
      const lifecycle: InspectableLifecycle = createLifecycle(new FreezingStrategy(), new RecordingBacktester());
      await lifecycle.addCompletedBars([{ ...createBar(completedOpenTime, 10), exchange, timeframe }]);
      const now = jest.spyOn(clock, 'now');

      expect((await lifecycle.processPriceTick(11, tickTime)).times.open).toBe(openTime);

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
    const liveBars: Bar[] = lifecycle.bars;
    const copy = new Map<number, string>();
    const now = jest.spyOn(clock, 'now');
    let earlierBarUpdates: number = 0;

    const applyChangedBars = (observedTicks?: number[]): void => {
      const changedBars: Bar[] = lifecycle.getChangedBars();
      const lastOpenTime: number = liveBars.at(-1)!.times.open;
      earlierBarUpdates += changedBars.filter((bar) => bar.times.open !== lastOpenTime && copy.has(bar.times.open)).length;
      changedBars.forEach((bar) => copy.set(bar.times.open, JSON.stringify(bar)));

      const observedBars: Bar[] = observedTicks
        ? [...liveBars.slice(0, -1), { ...liveBars.at(-1)!, prices: createBarFromTicks(observedTicks, 0).prices }]
        : liveBars;

      expect(liveBars.map((bar) => copy.get(bar.times.open))).toEqual(observedBars.map((bar) => JSON.stringify(bar)));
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
