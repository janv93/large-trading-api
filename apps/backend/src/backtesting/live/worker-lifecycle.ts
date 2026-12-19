import { BacktestSignal, Bar, BarPrices, StrategyParams } from '@shared';
import { BacktesterState, LiveFundingTimeRange, LivePriceTick, StrategyState } from '@interfaces';
import clock from '@clock';
import { calcBarCloseTime } from '@utils';

export default class LiveWorkerLifecycle {
  private readonly bars: Bar[] = [];
  private readonly sentBarTexts: string[] = [];
  private readonly strategyState: StrategyState = {};
  private observedPrices?: BarPrices;
  private readonly backtesterState: BacktesterState = {};

  public constructor(
    private readonly strategyInstance: any,
    private readonly backtesterInstance: any,
    private readonly strategyParams: StrategyParams,
    private readonly commission: number,
  ) {}

  public async addCompletedBars(bars: Bar[]): Promise<void> {
    for (const bar of bars) {
      this.bars.push(bar);
      await this.runStrategy();
      this.strategyState.barDone = false;
      this.runBacktester();
    }
  }

  public getNextOpenTime(): number {
    return this.calcCloseTime(this.bars.at(-1)!.times.open);
  }

  public hasMissingBarsBefore(time: number): boolean {
    return time >= this.calcCloseTime(this.getNextOpenTime());
  }

  public getCompletedBarFundingTimeRange(): LiveFundingTimeRange | undefined {
    if (!this.isActiveBarCompleted()) return undefined;
    const previousBarCloseTime: number = this.calcCloseTime(this.bars.at(-2)!.times.open);
    const completedBarCloseTime: number = this.getNextOpenTime();
    return { startTime: previousBarCloseTime, endTime: completedBarCloseTime - 1 };
  }

  public finalizeBar(fundingRate: number): void {
    const completedBar: Bar = this.bars.at(-1)!;
    completedBar.prices = this.observedPrices!;
    completedBar.fundingRate = fundingRate;
    this.strategyState.barDone = false;
    this.observedPrices = undefined;
  }

  public async processPriceTick({ price, time }: LivePriceTick): Promise<void> {
    if (!this.isActiveOrNewBarTime(time) || price === this.observedPrices?.close) return;
    const prices: BarPrices = { open: price, high: price, low: price, close: price };

    if (!this.observedPrices) {
      this.bars.push(this.createBar(prices, this.calcNewBarOpenTime(time)));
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

  public getChangedBars(): Bar[] {
    const changedBars: Bar[] = [];

    this.bars.forEach((bar: Bar, index: number) => {
      const observedBar: Bar = this.getBarWithObservedPrices(bar, index);
      const text: string = JSON.stringify(observedBar);

      if (text !== this.sentBarTexts[index]) {
        this.sentBarTexts[index] = text;
        changedBars.push(observedBar);
      }
    });

    return changedBars;
  }

  private getBarWithObservedPrices(bar: Bar, index: number): Bar {
    if (this.observedPrices && index === this.bars.length - 1) return { ...bar, prices: this.observedPrices };
    return bar;
  }

  private isActiveBarCompleted(): boolean {
    return !!this.observedPrices && clock.now() >= this.getNextOpenTime();
  }

  private isActiveOrNewBarTime(time: number): boolean {
    if (this.observedPrices) return time >= this.bars.at(-1)!.times.open && time < this.getNextOpenTime();
    return time >= this.getNextOpenTime();
  }

  private calcNewBarOpenTime(time: number): number {
    let openTime: number = this.getNextOpenTime();

    while (this.calcCloseTime(openTime) <= time) {
      openTime = this.calcCloseTime(openTime);
    }

    return openTime;
  }

  private calcCloseTime(openTime: number): number {
    const lastBar: Bar = this.bars.at(-1)!;
    return calcBarCloseTime(openTime, lastBar.timeframe, lastBar.exchange);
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
      fundingRate: 0,
      backtest: { signals: [] },
    };
  }

  private async runStrategy(): Promise<void> {
    await this.strategyInstance.stepSetSignals(this.bars, this.strategyState, this.strategyParams);
  }

  private runBacktester(): void {
    this.backtesterInstance.stepCalcBacktestPerformance(this.bars, this.backtesterState, this.commission);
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
