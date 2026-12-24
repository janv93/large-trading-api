import { BacktestSignal, BarPrices, Bars, StrategyParams, decodeBars, encodeBars } from '@shared';
import { BacktesterState, LiveFundingTimeRange, LivePriceTick, StrategyState } from '@interfaces';
import { calcBarCloseTime, calcNextBarOpenTime, clock } from '@utils';

export default class LiveWorkerLifecycle {
  private readonly sentBars: Bars;
  private readonly strategyState: StrategyState = {};
  private observedPrices?: BarPrices;
  private readonly backtesterState: BacktesterState = {};

  public constructor(
    private readonly bars: Bars,
    private readonly strategyInstance: any,
    private readonly backtesterInstance: any,
    private readonly strategyParams: StrategyParams,
    private readonly commission: number,
  ) {
    this.sentBars = new Bars(bars, bars.timeframe);
  }

  public async addCompletedBars(completedBars: Bars): Promise<void> {
    for (let i = 0; i < completedBars.count; i++) {
      this.bars.add(completedBars.getBar(i));
      await this.runStrategy();
      this.strategyState.barDone = false;
      this.runBacktester();
    }
  }

  public getNextOpenTime(): number {
    return this.calcCloseTime(this.getLastOpenTime());
  }

  public hasMissingBarsBefore(time: number): boolean {
    return time >= this.calcCloseTime(this.getNextOpenTime());
  }

  public getCompletedBarFundingTimeRange(): LiveFundingTimeRange | undefined {
    if (!this.isActiveBarCompleted()) return undefined;
    const previousBarCloseTime: number = this.calcCloseTime(this.bars.openTimes.at(this.bars.index - 1));
    const completedBarCloseTime: number = this.getNextOpenTime();
    return { startTime: previousBarCloseTime, endTime: completedBarCloseTime - 1 };
  }

  public finalizeBar(fundingRate: number): void {
    this.bars.fundingRates.set(this.bars.index, fundingRate);
    this.strategyState.barDone = false;
    this.observedPrices = undefined;
  }

  public async processPriceTick({ price, time }: LivePriceTick): Promise<void> {
    if (!this.isActiveOrNewBarTime(time) || price === this.observedPrices?.close) return;
    const prices: BarPrices = { open: price, high: price, low: price, close: price };

    if (!this.observedPrices) {
      const openTime: number = calcNextBarOpenTime(this.getLastOpenTime(), this.bars.timeframe, this.bars.exchange, time);
      this.bars.add({ openTime, prices, volume: 0, fundingRate: 0 });
      this.observedPrices = prices;
    } else {
      this.bars.setPrices(this.bars.index, prices);
    }

    if (!this.strategyState.barDone) {
      await this.runStrategy();
      this.bars.signals.set(this.bars.index, this.deduplicateSignals(this.bars.getSignals(this.bars.index)));
    }

    this.runBacktester();
    this.updateObservedPrices(price);
    this.bars.setPrices(this.bars.index, this.observedPrices);
  }

  public getEncodedChangedBars(): Uint8Array | undefined {
    const changedIndices: number[] = this.bars.getChangedIndices(this.sentBars);
    if (!changedIndices.length) return undefined;
    const encodedBars: Uint8Array = encodeBars(this.bars.select(changedIndices));
    this.sentBars.update(decodeBars(encodedBars));
    return encodedBars;
  }

  private isActiveBarCompleted(): boolean {
    return !!this.observedPrices && clock.now() >= this.getNextOpenTime();
  }

  private isActiveOrNewBarTime(time: number): boolean {
    if (this.observedPrices) return time >= this.getLastOpenTime() && time < this.getNextOpenTime();
    return time >= this.getNextOpenTime();
  }

  private getLastOpenTime(): number {
    return this.bars.openTimes.at(this.bars.index);
  }

  private calcCloseTime(openTime: number): number {
    return calcBarCloseTime(openTime, this.bars.timeframe, this.bars.exchange);
  }

  private updateObservedPrices(price: number): void {
    this.observedPrices!.high = Math.max(this.observedPrices!.high, price);
    this.observedPrices!.low = Math.min(this.observedPrices!.low, price);
    this.observedPrices!.close = price;
  }

  private async runStrategy(): Promise<void> {
    await this.strategyInstance.stepSetSignals(this.bars, this.strategyState, this.strategyParams);
  }

  private runBacktester(): void {
    this.backtesterInstance.stepCalcBacktestPerformance(this.bars, this.backtesterState, this.commission);
  }

  private deduplicateSignals(signals: readonly BacktestSignal[]): BacktestSignal[] {
    const identifiers = new Set<string>();

    return signals.filter((signal: BacktestSignal) => {
      if (signal.uniqueIdentifier === undefined) return true;
      if (identifiers.has(signal.uniqueIdentifier)) return false;
      identifiers.add(signal.uniqueIdentifier);
      return true;
    });
  }
}
