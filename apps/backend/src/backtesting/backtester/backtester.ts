import { ActivePositionsSummary, BacktesterPosition, BacktesterState, PositionTotals } from '@interfaces';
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
import { isTriggeredExitSignal } from '@utils';
import Base from '../../base';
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

    // condition only for extra performance to prevent calcs
    if (strategySignals.length || this.canExitPositions(state.activePositionsSummary, prices)) {
      this.updatePositions(bars, strategySignals, prices, commission, state);
    }

    this.updateBarFromState(bars, prices.close, state);
  }

  private updatePositions(
    bars: Bars,
    strategySignals: readonly BacktestSignal[],
    prices: BarPrices,
    commission: number,
    state: Required<BacktesterState>,
  ): void {
    this.catchBadSignals(strategySignals);
    const signals: readonly BacktestSignal[] = this.replaceExitAllSignals(bars, strategySignals, state.positions);
    this.exitPositionsBeforeBarClose(bars, signals, prices, commission, state);
    this.updateTrailingStopLosses(state.positions, prices);
    this.enterPositions(bars, signals, commission, state);
    this.exitPositionsAtBarClose(bars, prices.close, commission, state);
    state.activePositionsSummary = this.createActivePositionsSummary(state.positions);
  }

  private initState(state: BacktesterState): asserts state is Required<BacktesterState> {
    state.positions ??= [];
    state.activePositionsSummary ??= this.createActivePositionsSummary(state.positions);
    state.realizedProfit ??= 0;
    state.costs ??= 0;
    state.barIndex ??= 0;
  }

  // remove exited positions only when the next bar starts, because live runs a bar again on every tick, which would enter the positions entered in it again, and the next bar charges its funding to them
  private updateStateForNewBar(bars: Bars, state: Required<BacktesterState>): void {
    state.costs += this.calcFundingCost(state.positions, bars, bars.index - 1);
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

  private canExitPositions(summary: ActivePositionsSummary, prices: BarPrices): boolean {
    return summary.hasTrailingStopLoss || prices.low <= summary.nearestExitPriceBelow || prices.high >= summary.nearestExitPriceAbove;
  }

  private createActivePositionsSummary(positions: BacktesterPosition[]): ActivePositionsSummary {
    const long: PositionTotals = { quantity: 0, entryValue: 0 };
    const short: PositionTotals = { quantity: 0, entryValue: 0 };
    let nearestExitPriceBelow = -Infinity;
    let nearestExitPriceAbove = Infinity;
    let hasTrailingStopLoss = false;

    for (const position of positions) {
      if (position.exited) continue;

      const { quantity, entryPrice, liquidationPrice, takeProfitPrice, stopLossPrice, trailingStopLoss } = position;
      if (trailingStopLoss) hasTrailingStopLoss = true;

      if (position.entrySize > 0) {
        // long
        long.quantity += quantity;
        long.entryValue += quantity * entryPrice;
        nearestExitPriceBelow = Math.max(nearestExitPriceBelow, liquidationPrice, stopLossPrice ?? -Infinity);
        nearestExitPriceAbove = Math.min(nearestExitPriceAbove, takeProfitPrice ?? Infinity);
      } else {
        // short
        short.quantity += quantity;
        short.entryValue += quantity * entryPrice;
        nearestExitPriceBelow = Math.max(nearestExitPriceBelow, takeProfitPrice ?? -Infinity);
        nearestExitPriceAbove = Math.min(nearestExitPriceAbove, liquidationPrice, stopLossPrice ?? Infinity);
      }
    }

    return { long, short, nearestExitPriceBelow, nearestExitPriceAbove, hasTrailingStopLoss };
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

  private updateBarFromState(bars: Bars, closePrice: number, state: Required<BacktesterState>): void {
    const { long, short }: ActivePositionsSummary = state.activePositionsSummary;
    const longProfit: number = this.calcProfit(long, closePrice);
    const shortProfit: number = this.calcProfit(short, closePrice);
    const profitWithoutCosts: number = state.realizedProfit + longProfit + shortProfit;
    const longSize: number = long.entryValue + longProfit;
    const shortSize: number = short.entryValue - shortProfit;

    bars.profitsWithCosts.set(bars.index, profitWithoutCosts - state.costs);
    bars.profitsWithoutCosts.set(bars.index, profitWithoutCosts);
    bars.activePositionSizes.set(bars.index, longSize + shortSize);
  }

  private calcProfit({ quantity, entryValue }: PositionTotals, price: number): number {
    return quantity * price - entryValue;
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
    const entryValue: number = position.quantity * position.entryPrice;
    const exitValue: number = position.quantity * exitSignal.price;
    state.realizedProfit += exitValue - entryValue;
    if (exitSignal.signal !== Signal.Liquidation) state.costs += commission * Math.abs(exitValue);

    if (isTriggeredExitSignal(exitSignal.signal)) bars.addSignal(exitSignal);

    // remember which signal exited the position, for completeness as counterpart to entrySignalReference
    position.exitSignalReference = { barIndex: bars.index, signalIndex: bars.getSignals(bars.index).indexOf(exitSignal) };
    position.exited = true;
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

  private enterPositions(bars: Bars, signals: readonly BacktestSignal[], commission: number, state: Required<BacktesterState>): void {
    signals.forEach((signal: BacktestSignal, signalIndex: number) => {
      if (!opensPosition(signal)) return;

      const entrySignalReference: SignalReference = { barIndex: bars.index, signalIndex };

      const positionExists: boolean = state.positions.some((position) => {
        return this.isSameSignalReference(position.entrySignalReference, entrySignalReference);
      });

      if (!positionExists) {
        state.positions.push(this.createPosition(signal, entrySignalReference, bars));
        state.costs += commission * signal.size!;
      }
    });
  }

  private calcFundingCost(positions: BacktesterPosition[], bars: Bars, barIndex: number): number {
    const fundingRate: number = bars.fundingRates.at(barIndex);
    if (!fundingRate) return 0;

    const openPrice: number = bars.openPrices.at(barIndex);
    let fundingCost = 0;

    for (const position of positions) {
      if (position.entrySignalReference.barIndex === barIndex) continue;

      const valueAtOpen: number = position.quantity * openPrice;
      fundingCost += fundingRate * valueAtOpen;
    }

    return fundingCost;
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
    const entrySize: number = isLong ? signal.size! : -signal.size!;

    return {
      exited: false,
      entrySize,
      quantity: entrySize / signal.price,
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
