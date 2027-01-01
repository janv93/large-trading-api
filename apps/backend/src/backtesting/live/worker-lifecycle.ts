import { BarPrices, Bars, StrategyParams, encodeBars } from '@shared';
import { LiveFundingTimeRange, LivePriceTick } from '@interfaces';
import { calcBarCloseTime, calcNextBarOpenTime, clock } from '@utils';
import BacktestStepper from '../backtest-stepper';

export default class LiveWorkerLifecycle {
  private readonly changedIndices = new Set<number>();
  private readonly backtestStepper: BacktestStepper;
  private observedPrices?: BarPrices;

  public constructor(
    private readonly bars: Bars,
    strategyInstance: any,
    backtesterInstance: any,
    strategyParams: StrategyParams,
    commission: number,
  ) {
    this.backtestStepper = new BacktestStepper(bars, strategyInstance, backtesterInstance, strategyParams, commission);
    this.bars.addChangeCallback((index) => this.changedIndices.add(index));
  }

  public async addCompletedBars(completedBars: Bars): Promise<void> {
    for (let i = 0; i < completedBars.lengthAtIndex; i++) {
      this.bars.addFrom(completedBars, i);
      await this.backtestStepper.stepCompletedBar();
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
    this.observedPrices = undefined;
  }

  public async processPriceTick({ price, time }: LivePriceTick): Promise<void> {
    if (!this.isActiveOrNewBarTime(time) || price === this.observedPrices?.close) return;
    const prices: BarPrices = { open: price, high: price, low: price, close: price };

    if (!this.observedPrices) {
      const openTime: number = calcNextBarOpenTime(this.getLastOpenTime(), this.bars.timeframe, this.bars.exchange, time);
      this.bars.add(openTime, prices, 0);
      this.backtestStepper.startTicksOfBar();
      this.observedPrices = prices;
    } else {
      this.bars.setPrices(this.bars.index, prices);
    }

    await this.backtestStepper.stepTick();
    this.updateObservedPrices(price);
    this.bars.setPrices(this.bars.index, this.observedPrices);
  }

  public getEncodedChangedBars(): Uint8Array | undefined {
    if (!this.changedIndices.size) return undefined;
    const changedIndices: number[] = [...this.changedIndices].sort((a, b) => a - b);
    this.changedIndices.clear();
    return encodeBars(this.bars.select(changedIndices));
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
}
