import {
  BacktestSignal,
  BarPrices,
  Bars,
  Signal,
  SignalReference,
  TakeProfitStopLoss,
  TrailingStopLoss,
  isExitSignal,
  opensPosition,
} from '@shared';
import { BacktesterPosition, BacktesterState } from '@interfaces';
import Base from '../../base';
import { calcPriceChange, isTriggeredExitSignal } from '@utils';
import { calcTrueRange } from '../../patterns/indicators/atr';

export default class Backtester extends Base {
  public calcBacktestPerformanceForAllBars(bars: Bars, commission: number, onStepDone: () => void): void {
    const state: BacktesterState = {};
    bars.restart();

    while (bars.next()) {
      this.stepCalcBacktestPerformance(bars, state, commission);
      onStepDone();
    }
  }

  /**
   * @param bars the bars, standing at the bar to calculate
   * @param state the active positions, the running profits and the index of the current bar; pass the same object for every bar of a ticker
   * @param commission commission of exchange, e.g. 0.0006 = 0.06%
   */
  public stepCalcBacktestPerformance(bars: Bars, state: BacktesterState, commission: number): void {
    this.initState(state);

    if (state.barIndex < bars.index) this.updateStateForNewBar(bars, state);

    const strategySignals: readonly BacktestSignal[] = bars.getSignals(bars.index);
    const prices: BarPrices = bars.getPrices(bars.index);

    this.catchBadSignals(strategySignals);
    const signals: readonly BacktestSignal[] = this.replaceExitAllSignals(bars, strategySignals, state.positions);
    this.exitPositionsBeforeBarClose(bars, signals, prices, commission, state);
    this.updateTrailingStopLosses(state.positions, prices);

    const entrySignals: BacktestSignal[] = this.addNewPositions(state.positions, bars, signals);
    state.profitWithCosts -= this.calcEntryFee(entrySignals, commission);

    this.exitPositionsAtBarClose(bars, prices.close, commission, state);
    this.applyPriceChangeToActivePositions(prices.close, state);
    this.updateBarFromState(bars, state);
  }

  private initState(state: BacktesterState): asserts state is Required<BacktesterState> {
    state.positions ??= [];
    state.profitWithCosts ??= 0;
    state.profitWithoutCosts ??= 0;
    state.barIndex ??= 0;
  }

  // remove exited positions only when the next bar starts, because live runs a bar again on every tick, which would enter the positions entered in it again, and the next bar charges its funding to them
  private updateStateForNewBar(bars: Bars, state: Required<BacktesterState>): void {
    state.profitWithCosts -= this.calcFundingCost(state.positions, bars, bars.index - 1);
    if (state.positions.some((p) => p.exited)) state.positions = state.positions.filter((p) => !p.exited);
    state.barIndex = bars.index;
  }

  private catchBadSignals(signals: readonly BacktestSignal[]): void {
    for (const signal of signals) {
      if (isTriggeredExitSignal(signal.signal)) continue;

      if (!Number.isFinite(signal.price) || signal.price <= 0) {
        throw new Error(`${signal.signal} signal has price ${signal.price}, but it needs a positive finite price`);
      }

      if (isExitSignal(signal.signal)) continue;

      const size: number | undefined = signal.size;

      if (size === undefined || !Number.isFinite(size) || size < 0) {
        throw new Error(`${signal.signal} signal has size ${size}, but an entry needs a positive finite size, or 0 for no trade`);
      }
    }
  }

  private exitPositionsBeforeBarClose(
    bars: Bars,
    signals: readonly BacktestSignal[],
    prices: BarPrices,
    commission: number,
    state: Required<BacktesterState>,
  ): void {
    const exitSignals: BacktestSignal[] = signals.filter((signal) => signal.signal === Signal.Exit);

    for (const position of state.positions) {
      if (position.exited) continue;

      const exitSignal: BacktestSignal | undefined =
        this.getExitSignalAtBarOpen(position, prices.open) ?? this.getExitSignalWithinBar(position, exitSignals, prices);

      if (exitSignal) this.exitPosition(position, exitSignal, bars, commission, state);
    }
  }

  private updateTrailingStopLosses(positions: BacktesterPosition[], prices: BarPrices): void {
    for (const position of positions) {
      if (!position.exited && position.trailingStopLoss) this.updateStopLoss(position, position.trailingStopLoss, prices);
    }
  }

  private exitPositionsAtBarClose(bars: Bars, closePrice: number, commission: number, state: Required<BacktesterState>): void {
    for (const position of state.positions) {
      if (position.exited) continue;

      const exitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(position, closePrice, closePrice);

      if (exitSignal) this.exitPosition(position, exitSignal, bars, commission, state);
    }
  }

  private applyPriceChangeToActivePositions(closePrice: number, state: Required<BacktesterState>): void {
    for (const position of state.positions) {
      if (!position.exited) this.applyPriceChange(position, closePrice, state);
    }
  }

  private updateBarFromState(bars: Bars, state: Required<BacktesterState>): void {
    bars.profitsWithCosts.set(bars.index, state.profitWithCosts);
    bars.profitsWithoutCosts.set(bars.index, state.profitWithoutCosts);
    bars.activePositionSizes.set(bars.index, this.calcActivePositionSize(state.positions));
  }

  private getExitSignalAtBarOpen(position: BacktesterPosition, openPrice: number): BacktestSignal | undefined {
    if (this.isLiquidation(position, openPrice, openPrice)) {
      return this.createTriggeredExitSignal(position, Signal.Liquidation, position.liquidationPrice);
    }

    const triggeredExitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(position, openPrice, openPrice);

    return triggeredExitSignal && { ...triggeredExitSignal, price: openPrice };
  }

  private getExitSignalWithinBar(
    position: BacktesterPosition,
    exitSignals: BacktestSignal[],
    prices: BarPrices,
  ): BacktestSignal | undefined {
    const exitSignal: BacktestSignal | undefined = this.findExitSignal(position, exitSignals);
    const triggeredExitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(position, prices.low, prices.high);

    if (!triggeredExitSignal) return exitSignal;
    if (!exitSignal) return triggeredExitSignal;
    // the triggered exit came first if the exit signal's price lies beyond it
    if (this.isExitTriggeredAt(position, exitSignal.price)) return triggeredExitSignal;

    if (position.entrySize > 0) {
      // long
      return exitSignal.price < triggeredExitSignal.price ? exitSignal : triggeredExitSignal; // again, take the price that would result in max loss, max risk
    } else {
      // short
      return exitSignal.price > triggeredExitSignal.price ? exitSignal : triggeredExitSignal;
    }
  }

  private getTriggeredExitSignal(position: BacktesterPosition, low: number, high: number): BacktestSignal | undefined {
    if (this.isStopLossTrigger(position, low, high) && !this.isStopLossBeyondLiquidation(position)) {
      // sl has precedence over liquidation because the price reaches it first, unless it lies beyond the liquidation price
      return this.createTriggeredExitSignal(position, Signal.StopLoss, position.stopLossPrice!);
    }

    if (this.isLiquidation(position, low, high)) {
      // liquidation has precedence over take profit because we calculate with max loss, max risk, since intra-bar we can't determine which came first
      return this.createTriggeredExitSignal(position, Signal.Liquidation, position.liquidationPrice);
    }

    if (this.isTakeProfitTrigger(position, low, high)) {
      return this.createTriggeredExitSignal(position, Signal.TakeProfit, position.takeProfitPrice!);
    }

    return undefined;
  }

  private isExitTriggeredAt(position: BacktesterPosition, price: number): boolean {
    return this.getTriggeredExitSignal(position, price, price) !== undefined;
  }

  private createTriggeredExitSignal(position: BacktesterPosition, signal: Signal, price: number): BacktestSignal {
    return { signal, price, entrySignalReferences: [position.entrySignalReference] };
  }

  private findExitSignal(position: BacktesterPosition, exitSignals: BacktestSignal[]): BacktestSignal | undefined {
    return exitSignals.find((exitSignal) => this.referencesPosition(exitSignal, position));
  }

  private replaceExitAllSignals(
    bars: Bars,
    signals: readonly BacktestSignal[],
    positions: BacktesterPosition[],
  ): readonly BacktestSignal[] {
    if (!signals.some((s) => s.signal === Signal.ExitAll)) return signals;

    const entrySignalReferences: SignalReference[] = positions.filter((p) => !p.exited).map((p) => p.entrySignalReference);

    const replacedSignals: BacktestSignal[] = signals.map((s) => {
      return s.signal === Signal.ExitAll ? { ...s, signal: Signal.Exit, entrySignalReferences } : s;
    });

    bars.signals.set(bars.index, replacedSignals);
    return replacedSignals;
  }

  private referencesPosition(signal: BacktestSignal, position: BacktesterPosition): boolean {
    return (
      signal.entrySignalReferences?.some((signalReference: SignalReference) => {
        return this.isSameSignalReference(signalReference, position.entrySignalReference);
      }) ?? false
    );
  }

  private isSameSignalReference(a: SignalReference, b: SignalReference): boolean {
    return a.barIndex === b.barIndex && a.signalIndex === b.signalIndex;
  }

  private exitPosition(
    position: BacktesterPosition,
    exitSignal: BacktestSignal,
    bars: Bars,
    commission: number,
    state: Required<BacktesterState>,
  ): void {
    this.applyPriceChange(position, exitSignal.price, state);
    state.profitWithCosts -= this.calcExitFee(position, exitSignal, commission);

    if (isTriggeredExitSignal(exitSignal.signal)) bars.addSignal(exitSignal);

    // remember which signal exited the position, for completeness as counterpart to entrySignalReference
    position.exitSignalReference = { barIndex: bars.index, signalIndex: bars.getSignals(bars.index).indexOf(exitSignal) };
    position.exited = true;
  }

  private applyPriceChange(position: BacktesterPosition, price: number, state: Required<BacktesterState>): void {
    const profitChange: number = ((price - position.price) / position.entryPrice) * position.entrySize;
    state.profitWithCosts += profitChange;
    state.profitWithoutCosts += profitChange;
    position.price = price;
  }

  private calcExitFee(position: BacktesterPosition, exitSignal: BacktestSignal, commission: number): number {
    if (exitSignal.signal === Signal.Liquidation) {
      return 0;
    } else {
      // first determine at which price the position was exited
      const priceChange: number = calcPriceChange(position.entryPrice, exitSignal.price);
      // then determine the value of the exit trade
      const exitValue: number = position.entrySize * (1 + priceChange);
      // then calculate commission on that value
      const fee: number = commission * Math.abs(exitValue);
      return fee;
    }
  }

  // update highest and lowest price and trailing stop loss of existing position in case it was not exited
  private updateStopLoss(position: BacktesterPosition, { stopLoss, percentOfProfit }: TrailingStopLoss, prices: BarPrices): void {
    position.highestPrice = Math.max(position.highestPrice, prices.high);
    position.lowestPrice = Math.min(position.lowestPrice, prices.low);

    if (position.entrySize > 0) {
      // long
      const baseSLPrice: number = position.highestPrice * (1 - stopLoss);
      let newStopLossPrice: number = baseSLPrice;

      if (percentOfProfit !== undefined) {
        const absoluteProfit = position.highestPrice - position.entryPrice;
        const profitToKeep = absoluteProfit * percentOfProfit;
        const percentOfProfitSLPrice = position.entryPrice + profitToKeep;
        newStopLossPrice = Math.min(baseSLPrice, percentOfProfitSLPrice);
      }

      if (newStopLossPrice > position.stopLossPrice!) {
        position.stopLossPrice = newStopLossPrice;
      }
    } else {
      // short
      const baseSLPrice: number = position.lowestPrice * (1 + stopLoss);
      let newStopLossPrice: number = baseSLPrice;

      if (percentOfProfit !== undefined) {
        const absoluteProfit = position.entryPrice - position.lowestPrice;
        const profitToKeep = absoluteProfit * percentOfProfit;
        const percentOfProfitSLPrice = position.entryPrice - profitToKeep;
        newStopLossPrice = Math.max(baseSLPrice, percentOfProfitSLPrice);
      }

      if (newStopLossPrice < position.stopLossPrice!) {
        position.stopLossPrice = newStopLossPrice;
      }
    }
  }

  private addNewPositions(positions: BacktesterPosition[], bars: Bars, signals: readonly BacktestSignal[]): BacktestSignal[] {
    const entrySignals: BacktestSignal[] = [];

    signals.forEach((signal: BacktestSignal, signalIndex: number) => {
      if (!opensPosition(signal)) return;

      const entrySignalReference: SignalReference = { barIndex: bars.index, signalIndex };

      const positionExists: boolean = positions.some((position) => {
        return this.isSameSignalReference(position.entrySignalReference, entrySignalReference);
      });

      if (!positionExists) {
        positions.push(this.createPosition(signal, entrySignalReference, bars));
        entrySignals.push(signal);
      }
    });

    return entrySignals;
  }

  private calcEntryFee(signals: BacktestSignal[], commission: number): number {
    let totalEntryFee = 0;

    for (const signal of signals) {
      totalEntryFee += commission * signal.size!;
    }

    return totalEntryFee;
  }

  private calcFundingCost(positions: BacktesterPosition[], bars: Bars, barIndex: number): number {
    const fundingRate: number = bars.fundingRates.at(barIndex);
    if (!fundingRate) return 0;

    const openPrice: number = bars.openPrices.at(barIndex);
    let fundingCost = 0;

    for (const position of positions) {
      if (position.entrySignalReference.barIndex === barIndex) continue;

      const valueAtOpen: number = position.entrySize * (1 + calcPriceChange(position.entryPrice, openPrice));
      fundingCost += fundingRate * valueAtOpen;
    }

    return fundingCost;
  }

  private calcActivePositionSize(positions: BacktesterPosition[]): number {
    let activePositionSize = 0;

    for (const position of positions) {
      if (!position.exited) activePositionSize += this.calcCurrentSize(position);
    }

    return activePositionSize;
  }

  private calcCurrentSize(position: BacktesterPosition): number {
    const priceChange: number = calcPriceChange(position.entryPrice, position.price);

    if (position.entrySize > 0) {
      // long
      return position.entrySize * (1 + priceChange);
    } else {
      // short
      return position.entrySize * (1 - priceChange);
    }
  }

  private calcVolatility(bars: Bars, barIndex: number): number {
    const PERIOD = 14;
    const firstBarIndex: number = Math.max(1, barIndex - PERIOD + 1);
    let trueRangeSum: number = 0;
    let count: number = 0;

    for (let i = firstBarIndex; i <= barIndex; i++) {
      trueRangeSum += calcTrueRange(bars, i);
      count++;
    }

    const atr: number = count > 0 ? trueRangeSum / count : 0;
    return atr / bars.closePrices.at(barIndex); // normalized ATR as fraction of price
  }

  private createPosition(signal: BacktestSignal, entrySignalReference: SignalReference, bars: Bars): BacktesterPosition {
    const tSl: TrailingStopLoss | undefined = signal.positionExitTrigger?.tSl;
    const { takeProfit, stopLoss } = this.resolveTpSl(signal.positionExitTrigger?.tpSl, tSl, bars);

    this.assertParam({ takeProfit });
    this.assertParam({ stopLoss });
    this.assertParam({ percentOfProfit: tSl?.percentOfProfit });
    const isLong: boolean = signal.signal === Signal.Buy;

    return {
      exited: false,
      entrySize: isLong ? signal.size! : -signal.size!,
      price: signal.price,
      entryPrice: signal.price,
      highestPrice: 0,
      lowestPrice: Infinity,
      liquidationPrice: isLong ? 0 : signal.price * 2,
      takeProfitPrice: this.calcTakeProfitPrice(signal.price, takeProfit, signal.signal),
      stopLossPrice: this.calcStopLossPrice(signal.price, stopLoss, signal.signal),
      trailingStopLoss: tSl,
      entrySignalReference,
    };
  }

  private isLiquidation(position: BacktesterPosition, low: number, high: number): boolean {
    if (position.entrySize > 0) {
      // long
      return low <= position.liquidationPrice; // for now, without leverage, long liquidation cannot be triggered (except weird cases like negative prices on oil, will not consider that)
    } else {
      //short
      return high >= position.liquidationPrice;
    }
  }

  private isTakeProfitTrigger(position: BacktesterPosition, low: number, high: number): boolean {
    if (!position.takeProfitPrice) return false;

    if (position.entrySize > 0) {
      // long
      return high > position.takeProfitPrice;
    } else {
      // short
      return low < position.takeProfitPrice;
    }
  }

  private isStopLossTrigger(position: BacktesterPosition, low: number, high: number): boolean {
    if (!position.stopLossPrice) return false;

    if (position.entrySize > 0) {
      // long
      return low < position.stopLossPrice;
    } else {
      // short
      return high > position.stopLossPrice;
    }
  }

  private isStopLossBeyondLiquidation(position: BacktesterPosition): boolean {
    const stopLossPrice: number = position.stopLossPrice!;
    return position.entrySize > 0 ? stopLossPrice < position.liquidationPrice : stopLossPrice > position.liquidationPrice;
  }

  private resolveTpSl(
    tpSl: TakeProfitStopLoss | undefined,
    tSl: TrailingStopLoss | undefined,
    bars: Bars,
  ): { takeProfit: number | undefined; stopLoss: number | undefined } {
    if (tpSl?.asVolatilityFactor) {
      const volatility: number = bars.index > 0 ? this.calcVolatility(bars, bars.index - 1) : 0; // completed bars only, so repeated evaluations of a bar agree
      return { takeProfit: tpSl.takeProfit * volatility, stopLoss: tpSl.stopLoss * volatility };
    } else if (tpSl) {
      return { takeProfit: tpSl.takeProfit, stopLoss: tpSl.stopLoss };
    } else if (tSl) {
      return { takeProfit: undefined, stopLoss: tSl.stopLoss };
    }

    return { takeProfit: undefined, stopLoss: undefined };
  }

  private calcTakeProfitPrice(entryPrice: number, takeProfit: number | undefined, signal: Signal): number | undefined {
    if (takeProfit === undefined) return undefined;
    return signal === Signal.Buy ? entryPrice * (1 + takeProfit) : entryPrice * (1 - takeProfit);
  }

  private calcStopLossPrice(entryPrice: number, stopLoss: number | undefined, signal: Signal): number | undefined {
    if (stopLoss === undefined) return undefined;
    return signal === Signal.Buy ? entryPrice * (1 - stopLoss) : entryPrice * (1 + stopLoss);
  }

  private assertParam(param: Record<string, number | undefined>): void {
    const [name, value] = Object.entries(param)[0];
    if (value !== undefined && isNaN(value)) throw new Error(`${name} is NaN`);
  }
}
