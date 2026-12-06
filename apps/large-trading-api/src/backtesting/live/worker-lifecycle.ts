import { BacktesterState, BacktestSignal, Bar, BarPrices, LiveLatestPrice, LiveStrategyState, LiveWorkerLifecycleOptions } from '@shared';

export default class LiveWorkerLifecycle {
  private readonly bars: Bar[] = [];
  private readonly sentBarTexts: string[] = [];
  private readonly strategyState: LiveStrategyState = {};
  private observedPrices?: BarPrices;
  private readonly backtesterState: BacktesterState = {};

  public constructor(private readonly options: LiveWorkerLifecycleOptions) {}

  public async addCompletedBars(bars: Bar[]): Promise<void> {
    for (const bar of bars) {
      this.bars.push(bar);
      await this.runStrategy();
      this.strategyState.barDone = false;
      this.runBacktester();
    }
  }

  public getNextOpenTime(): number {
    return this.bars.at(-1)!.times.open + this.options.timeframeMs;
  }

  public hasMissingBarsBefore(time: number): boolean {
    return time >= this.getNextOpenTime() + this.options.timeframeMs;
  }

  public finalizeBar(): void {
    if (!this.observedPrices || !this.isActiveBarClosed()) return;
    this.bars.at(-1)!.prices = this.observedPrices;
    this.strategyState.barDone = false;
    this.observedPrices = undefined;
  }

  public async processTick({ price, time }: LiveLatestPrice): Promise<void> {
    const openTime: number = time - (time % this.options.timeframeMs);
    if (!this.isActiveOrNewBarOpenTime(openTime) || price === this.observedPrices?.close) return;
    const prices: BarPrices = { open: price, high: price, low: price, close: price };

    if (!this.observedPrices) {
      this.bars.push(this.createBar(prices, openTime));
      this.observedPrices = prices;
    } else {
      this.bars.at(-1)!.prices = prices;
    }

    if (!this.strategyState.barDone) {
      await this.runStrategy();
      this.bars.at(-1)!.backtest.signals = this.deduplicateSignals(this.bars.at(-1)!.backtest.signals);
    }

    this.runBacktester();
    this.updateObservedPrices(price);
  }

  public takeChangedBars(): Bar[] {
    const changedBars: Bar[] = [];

    this.bars.forEach((bar: Bar, index: number) => {
      const text: string = JSON.stringify(bar);

      if (text !== this.sentBarTexts[index]) {
        this.sentBarTexts[index] = text;
        changedBars.push(bar);
      }
    });

    return changedBars;
  }

  private isActiveBarClosed(): boolean {
    return Date.now() >= this.bars.at(-1)!.times.open + this.options.timeframeMs;
  }

  private isActiveOrNewBarOpenTime(openTime: number): boolean {
    if (this.observedPrices) return openTime === this.bars.at(-1)!.times.open;
    return openTime > this.bars.at(-1)!.times.open;
  }

  private updateObservedPrices(price: number): void {
    this.observedPrices!.high = Math.max(this.observedPrices!.high, price);
    this.observedPrices!.low = Math.min(this.observedPrices!.low, price);
    this.observedPrices!.close = price;
  }

  private createBar(prices: BarPrices, openTime: number): Bar {
    const lastCompletedBar: Bar = this.bars.at(-1)!;

    return {
      symbol: lastCompletedBar.symbol,
      exchange: lastCompletedBar.exchange,
      feed: lastCompletedBar.feed,
      timeframe: lastCompletedBar.timeframe,
      times: { open: openTime },
      prices,
      volume: 0,
      backtest: { signals: [] },
    };
  }

  private async runStrategy(): Promise<void> {
    await this.options.strategyInstance.stepSetSignals(this.bars, this.strategyState, this.options.strategyConfig);
  }

  private runBacktester(): void {
    this.options.backtesterInstance.stepCalcBacktestPerformance(this.bars, this.backtesterState, this.options.commission);
  }

  private deduplicateSignals(signals: BacktestSignal[]): BacktestSignal[] {
    const identifiers = new Set<string>();

    return signals.filter((signal: BacktestSignal) => {
      if (signal.uniqueIdentifier === undefined) return true;
      if (identifiers.has(signal.uniqueIdentifier)) return false;
      identifiers.add(signal.uniqueIdentifier);
      return true;
    });
  }
}
