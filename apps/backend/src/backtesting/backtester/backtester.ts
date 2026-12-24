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
import { BacktesterState } from '@interfaces';
import Base from '../../base';
import { calcPriceChange, isTriggeredExitSignal } from '@utils';
import { calcTrueRange } from '../../patterns/indicators/atr';
import Positions from './positions';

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

    const signals: readonly BacktestSignal[] = bars.getSignals(bars.index);
    const prices: BarPrices = bars.getPrices(bars.index);

    this.catchBadSignals(signals);
    this.replaceExitAllSignals(state.positions, signals);
    this.exitPositionsBeforeBarClose(bars, signals, prices, commission, state);
    this.updateTrailingStopLosses(state.positions, prices);

    const entrySignals: BacktestSignal[] = this.addNewPositions(state.positions, bars, signals);
    state.profitWithCosts -= this.calcEntryFee(entrySignals, commission);

    this.exitPositionsAtBarClose(bars, prices.close, commission, state);
    this.applyPriceChangeToActivePositions(prices.close, state);
    this.updateBarFromState(bars, state);
  }

  private initState(state: BacktesterState): asserts state is Required<BacktesterState> {
    state.positions ??= new Positions();
    state.profitWithCosts ??= 0;
    state.profitWithoutCosts ??= 0;
    state.barIndex ??= 0;
  }

  // remove exited positions only when the next bar starts, because live runs a bar again on every tick, which would enter the positions entered in it again, and the next bar charges its funding to them
  private updateStateForNewBar(bars: Bars, state: Required<BacktesterState>): void {
    state.profitWithCosts -= this.calcFundingCost(state.positions, bars, bars.index - 1);
    state.positions.removeExited();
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
    const { positions } = state;
    const exitSignals: BacktestSignal[] = signals.filter((signal) => signal.signal === Signal.Exit);

    for (let i = 0; i < positions.count; i++) {
      if (positions.isExited(i)) continue;

      const exitSignal: BacktestSignal | undefined =
        this.getExitSignalAtBarOpen(positions, i, prices.open) ?? this.getExitSignalWithinBar(positions, i, exitSignals, prices);

      if (exitSignal) this.exitPosition(i, exitSignal, bars, commission, state);
    }
  }

  private updateTrailingStopLosses(positions: Positions, prices: BarPrices): void {
    for (let i = 0; i < positions.count; i++) {
      if (!positions.isExited(i) && positions.hasTrailingStopLoss(i)) this.updateTrailingStopLoss(positions, i, prices);
    }
  }

  private exitPositionsAtBarClose(bars: Bars, closePrice: number, commission: number, state: Required<BacktesterState>): void {
    const { positions } = state;

    for (let i = 0; i < positions.count; i++) {
      if (positions.isExited(i)) continue;

      const exitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(positions, i, closePrice, closePrice);

      if (exitSignal) this.exitPosition(i, exitSignal, bars, commission, state);
    }
  }

  private applyPriceChangeToActivePositions(closePrice: number, state: Required<BacktesterState>): void {
    for (let i = 0; i < state.positions.count; i++) {
      if (!state.positions.isExited(i)) this.applyPriceChange(i, closePrice, state);
    }
  }

  private updateBarFromState(bars: Bars, state: Required<BacktesterState>): void {
    bars.profitsWithCosts.set(bars.index, state.profitWithCosts);
    bars.profitsWithoutCosts.set(bars.index, state.profitWithoutCosts);
    bars.activePositionSizes.set(bars.index, this.calcActivePositionSize(state.positions));
  }

  private getExitSignalAtBarOpen(positions: Positions, i: number, openPrice: number): BacktestSignal | undefined {
    const triggeredExitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(positions, i, openPrice, openPrice);
    if (!triggeredExitSignal) return undefined;

    if (this.isLiquidation(positions, i, openPrice, openPrice)) {
      return this.createTriggeredExitSignal(positions, i, Signal.Liquidation, positions.liquidationPrices[i]);
    }

    return { ...triggeredExitSignal, price: openPrice };
  }

  private getExitSignalWithinBar(
    positions: Positions,
    i: number,
    exitSignals: BacktestSignal[],
    prices: BarPrices,
  ): BacktestSignal | undefined {
    const exitSignal: BacktestSignal | undefined = this.findExitSignal(positions, i, exitSignals);
    const triggeredExitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(positions, i, prices.low, prices.high);

    if (!triggeredExitSignal) return exitSignal;
    if (!exitSignal) return triggeredExitSignal;
    // the triggered exit came first if the exit signal's price lies beyond it
    if (this.isExitTriggeredAt(positions, i, exitSignal.price)) return triggeredExitSignal;

    if (positions.entrySizes[i] > 0) {
      // long
      return exitSignal.price < triggeredExitSignal.price ? exitSignal : triggeredExitSignal; // again, take the price that would result in max loss, max risk
    } else {
      // short
      return exitSignal.price > triggeredExitSignal.price ? exitSignal : triggeredExitSignal;
    }
  }

  private getTriggeredExitSignal(positions: Positions, i: number, low: number, high: number): BacktestSignal | undefined {
    const isLong: boolean = positions.entrySizes[i] > 0;
    const stopLossPrice: number = positions.stopLossPrices[i];
    const takeProfitPrice: number = positions.takeProfitPrices[i];
    const liquidationPrice: number = positions.liquidationPrices[i];
    const isStopLoss: boolean = isLong ? low < stopLossPrice : high > stopLossPrice;
    const isStopLossBeyondLiquidation: boolean = isLong ? stopLossPrice < liquidationPrice : stopLossPrice > liquidationPrice;
    const isTakeProfit: boolean = isLong ? high > takeProfitPrice : low < takeProfitPrice;

    if (isStopLoss && !isStopLossBeyondLiquidation) {
      // sl has precedence over liquidation because the price reaches it first, unless it lies beyond the liquidation price
      return this.createTriggeredExitSignal(positions, i, Signal.StopLoss, stopLossPrice);
    }

    if (this.isLiquidation(positions, i, low, high)) {
      // liquidation has precedence over take profit because we calculate with max loss, max risk, since intra-bar we can't determine which came first
      return this.createTriggeredExitSignal(positions, i, Signal.Liquidation, liquidationPrice);
    }

    if (isTakeProfit) {
      return this.createTriggeredExitSignal(positions, i, Signal.TakeProfit, takeProfitPrice);
    }

    return undefined;
  }

  private isExitTriggeredAt(positions: Positions, i: number, price: number): boolean {
    return this.getTriggeredExitSignal(positions, i, price, price) !== undefined;
  }

  private createTriggeredExitSignal(positions: Positions, i: number, signal: Signal, price: number): BacktestSignal {
    return { signal, price, entrySignalReferences: [positions.getEntrySignalReference(i)] };
  }

  private findExitSignal(positions: Positions, i: number, exitSignals: BacktestSignal[]): BacktestSignal | undefined {
    for (const exitSignal of exitSignals) {
      if (positions.isReferencedBy(i, exitSignal)) return exitSignal;
    }
  }

  private replaceExitAllSignals(positions: Positions, signals: readonly BacktestSignal[]): void {
    for (const signal of signals) {
      if (signal.signal === Signal.ExitAll) {
        signal.signal = Signal.Exit;
        signal.entrySignalReferences = positions.getActiveEntrySignalReferences();
      }
    }
  }

  private exitPosition(i: number, exitSignal: BacktestSignal, bars: Bars, commission: number, state: Required<BacktesterState>): void {
    this.applyPriceChange(i, exitSignal.price, state);
    state.profitWithCosts -= this.calcExitFee(state.positions, i, exitSignal, commission);

    if (isTriggeredExitSignal(exitSignal.signal)) bars.addSignal(exitSignal);

    // remember which signal exited the position, for completeness as counterpart to entrySignalReference
    state.positions.exit(i, { barIndex: bars.index, signalIndex: bars.getSignals(bars.index).indexOf(exitSignal) });
  }

  private applyPriceChange(i: number, price: number, state: Required<BacktesterState>): void {
    const { currentPrices, entryPrices, entrySizes } = state.positions;
    const profitChange: number = ((price - currentPrices[i]) / entryPrices[i]) * entrySizes[i];
    state.profitWithCosts += profitChange;
    state.profitWithoutCosts += profitChange;
    currentPrices[i] = price;
  }

  private calcExitFee(positions: Positions, i: number, exitSignal: BacktestSignal, commission: number): number {
    if (exitSignal.signal === Signal.Liquidation) {
      return 0;
    } else {
      // first determine at which price the position was exited
      const priceChange: number = calcPriceChange(positions.entryPrices[i], exitSignal.price);
      // then determine the value of the exit trade
      const exitValue: number = positions.entrySizes[i] * (1 + priceChange);
      // then calculate commission on that value
      const fee: number = commission * Math.abs(exitValue);
      return fee;
    }
  }

  // update highest and lowest price and trailing stop loss of existing position in case it was not exited
  private updateTrailingStopLoss(positions: Positions, i: number, prices: BarPrices): void {
    const { highestPrices, lowestPrices, stopLossPrices } = positions;
    highestPrices[i] = Math.max(highestPrices[i], prices.high);
    lowestPrices[i] = Math.min(lowestPrices[i], prices.low);
    const trailingStopLoss: number = positions.trailingStopLosses[i];
    const entryPrice: number = positions.entryPrices[i];
    const percentOfProfit: number = positions.percentsOfProfit[i];

    if (positions.entrySizes[i] > 0) {
      // long
      const baseSLPrice: number = highestPrices[i] * (1 - trailingStopLoss);
      let newStopLossPrice: number = baseSLPrice;

      if (!Number.isNaN(percentOfProfit)) {
        const absoluteProfit = highestPrices[i] - entryPrice;
        const profitToKeep = absoluteProfit * percentOfProfit;
        const percentOfProfitSLPrice = entryPrice + profitToKeep;
        newStopLossPrice = Math.min(baseSLPrice, percentOfProfitSLPrice);
      }

      if (newStopLossPrice > stopLossPrices[i]) {
        stopLossPrices[i] = newStopLossPrice;
      }
    } else {
      // short
      const baseSLPrice: number = lowestPrices[i] * (1 + trailingStopLoss);
      let newStopLossPrice: number = baseSLPrice;

      if (!Number.isNaN(percentOfProfit)) {
        const absoluteProfit = entryPrice - lowestPrices[i];
        const profitToKeep = absoluteProfit * percentOfProfit;
        const percentOfProfitSLPrice = entryPrice - profitToKeep;
        newStopLossPrice = Math.max(baseSLPrice, percentOfProfitSLPrice);
      }

      if (newStopLossPrice < stopLossPrices[i]) {
        stopLossPrices[i] = newStopLossPrice;
      }
    }
  }

  private addNewPositions(positions: Positions, bars: Bars, signals: readonly BacktestSignal[]): BacktestSignal[] {
    const entrySignals: BacktestSignal[] = [];

    signals.forEach((signal: BacktestSignal, signalIndex: number) => {
      if (!opensPosition(signal)) return;

      const entrySignalReference: SignalReference = { barIndex: bars.index, signalIndex };

      if (!positions.hasPosition(entrySignalReference)) {
        this.addPosition(positions, signal, entrySignalReference, bars);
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

  private calcFundingCost(positions: Positions, bars: Bars, barIndex: number): number {
    const fundingRate: number = bars.fundingRates.at(barIndex);
    if (!fundingRate) return 0;

    const openPrice: number = bars.openPrices.at(barIndex);
    let fundingCost = 0;

    for (let i = 0; i < positions.count; i++) {
      if (positions.entryBarIndices[i] === barIndex) continue;

      const valueAtOpen: number = positions.entrySizes[i] * (1 + calcPriceChange(positions.entryPrices[i], openPrice));
      fundingCost += fundingRate * valueAtOpen;
    }

    return fundingCost;
  }

  private calcActivePositionSize(positions: Positions): number {
    let activePositionSize = 0;

    for (let i = 0; i < positions.count; i++) {
      if (!positions.isExited(i)) activePositionSize += this.calcCurrentSize(positions, i);
    }

    return activePositionSize;
  }

  private calcCurrentSize(positions: Positions, i: number): number {
    const entrySize: number = positions.entrySizes[i];
    const priceChange: number = calcPriceChange(positions.entryPrices[i], positions.currentPrices[i]);

    if (entrySize > 0) {
      // long
      return entrySize * (1 + priceChange);
    } else {
      // short
      return entrySize * (1 - priceChange);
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

  private addPosition(positions: Positions, signal: BacktestSignal, entrySignalReference: SignalReference, bars: Bars): void {
    const tSl: TrailingStopLoss | undefined = signal.positionExitTrigger?.tSl;
    const { takeProfit, stopLoss } = this.resolveTpSl(signal.positionExitTrigger?.tpSl, tSl, bars);

    this.assertParam({ takeProfit });
    this.assertParam({ stopLoss });
    this.assertParam({ percentOfProfit: tSl?.percentOfProfit });
    const takeProfitPrice: number | undefined = this.calcTakeProfitPrice(signal.price, takeProfit, signal.signal);
    const stopLossPrice: number | undefined = this.calcStopLossPrice(signal.price, stopLoss, signal.signal);
    positions.add(signal, entrySignalReference, takeProfitPrice, stopLossPrice);
  }

  private isLiquidation(positions: Positions, i: number, low: number, high: number): boolean {
    if (positions.entrySizes[i] > 0) {
      // long
      return low <= positions.liquidationPrices[i]; // for now, without leverage, long liquidation cannot be triggered (except weird cases like negative prices on oil, will not consider that)
    } else {
      //short
      return high >= positions.liquidationPrices[i];
    }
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
