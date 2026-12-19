import { BacktestSignal, Bar, Signal, SignalReference, TakeProfitStopLoss, TrailingStopLoss, isExitSignal, opensPosition } from '@shared';
import { BacktesterPosition, BacktesterState } from '@interfaces';
import Base from '../../base';
import { calcPriceChange, isTriggeredExitSignal } from '@utils';
import { calcTrueRange } from '../../patterns/indicators/atr';

export default class Backtester extends Base {
  public async calcBacktestPerformance(bars: Bar[], commission: number, onStepDone: () => void | Promise<void>): Promise<void> {
    const state: BacktesterState = {};
    const window: Bar[] = []; // grown by push, a slice per bar would copy the whole prefix and make the run quadratic

    for (const bar of bars) {
      window.push(bar);
      this.stepCalcBacktestPerformance(window, state, commission);
      await onStepDone();
    }
  }

  /**
   * @param bars the bars up to and including the bar to calculate
   * @param state the active positions, the running profits and the index of the current bar; pass the same object for every bar of a ticker
   * @param commission commission of exchange, e.g. 0.0006 = 0.06%
   */
  public stepCalcBacktestPerformance(bars: Bar[], state: BacktesterState, commission: number): void {
    this.initState(state);

    const i: number = bars.length - 1;
    const bar: Bar = bars[i];

    if (state.barIndex < i) this.updateStateForNewBar(bars, i, state);

    this.catchBadSignalSizes(bar);
    this.replaceExitAllSignals(state.positions, bar);
    this.exitPositionsBeforeBarClose(bar, commission, state);
    this.updateTrailingStopLosses(bar, bars, state);

    const entrySignals: BacktestSignal[] = this.addNewPositions(state.positions, bars, i);
    state.profitWithCosts -= this.calcEntryFee(entrySignals, commission);

    this.exitPositionsAtBarClose(bar, commission, state);
    this.applyPriceChangeToActivePositions(bar, state);
    this.updateBarFromState(bar, state);
  }

  private initState(state: BacktesterState): asserts state is Required<BacktesterState> {
    state.positions ??= [];
    state.profitWithCosts ??= 0;
    state.profitWithoutCosts ??= 0;
    state.barIndex ??= 0;
  }

  // remove exited positions only when the next bar starts, because live runs a bar again on every tick, which would enter the positions entered in it again, and the next bar charges its funding to them
  private updateStateForNewBar(bars: Bar[], barIndex: number, state: Required<BacktesterState>): void {
    state.profitWithCosts -= this.calcFundingCost(state.positions, bars[barIndex - 1], barIndex - 1);
    state.positions = state.positions.filter((position) => !position.exited);
    state.barIndex = barIndex;
  }

  private catchBadSignalSizes(bar: Bar): void {
    bar.backtest.signals
      .filter((signal: BacktestSignal) => !isExitSignal(signal.signal))
      .forEach((signal: BacktestSignal) => {
        if (signal.size === undefined || !Number.isFinite(signal.size) || signal.size < 0) {
          throw new Error(`${signal.signal} signal has size ${signal.size}, but an entry needs a positive finite size, or 0 for no trade`);
        }
      });
  }

  private exitPositionsBeforeBarClose(bar: Bar, commission: number, state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.exited)
      .forEach((position: BacktesterPosition) => {
        const exitSignal: BacktestSignal | undefined =
          this.getExitSignalAtBarOpen(position, bar.prices.open) ?? this.getExitSignalWithinBar(position, bar);

        if (exitSignal) this.exitPosition(position, exitSignal, bar, commission, state);
      });
  }

  private updateTrailingStopLosses(bar: Bar, bars: Bar[], state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.exited)
      .forEach((position: BacktesterPosition) => this.updateExistingPosition(position, bar, bars));
  }

  private exitPositionsAtBarClose(bar: Bar, commission: number, state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.exited)
      .forEach((position: BacktesterPosition) => {
        const exitSignal: BacktestSignal | undefined = this.getExitSignalAtBarClose(position, bar.prices.close);

        if (exitSignal) this.exitPosition(position, exitSignal, bar, commission, state);
      });
  }

  private applyPriceChangeToActivePositions(bar: Bar, state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.exited)
      .forEach((position: BacktesterPosition) => this.applyPriceChange(position, bar.prices.close, state));
  }

  private updateBarFromState(bar: Bar, state: Required<BacktesterState>): void {
    bar.backtest.profitWithCosts = state.profitWithCosts;
    bar.backtest.profitWithoutCosts = state.profitWithoutCosts;
    bar.backtest.activePositionSize = this.calcPositionSize(state.positions);
  }

  private getExitSignalAtBarOpen(position: BacktesterPosition, open: number): BacktestSignal | undefined {
    if (this.isLiquidation(position, open, open)) {
      return this.createTriggeredExitSignal(position, Signal.Liquidation, position.liquidationPrice);
    }

    const triggeredExitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(position, open, open);

    return triggeredExitSignal && { ...triggeredExitSignal, price: open };
  }

  private getExitSignalWithinBar(position: BacktesterPosition, bar: Bar): BacktestSignal | undefined {
    const exitSignal: BacktestSignal | undefined = this.findExitBacktestSignal(position, bar);
    const triggeredExitSignal: BacktestSignal | undefined = this.getTriggeredExitSignal(position, bar.prices.low, bar.prices.high);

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

  private getExitSignalAtBarClose(position: BacktesterPosition, close: number): BacktestSignal | undefined {
    return this.getTriggeredExitSignal(position, close, close);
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

  private findExitBacktestSignal(position: BacktesterPosition, bar: Bar): BacktestSignal | undefined {
    return bar.backtest.signals.find((signal: BacktestSignal) => {
      if (signal.signal === Signal.Exit) {
        return this.referencesPosition(signal, position);
      }
    });
  }

  private replaceExitAllSignals(positions: BacktesterPosition[], bar: Bar): void {
    bar.backtest.signals.forEach((signal: BacktestSignal) => {
      if (signal.signal === Signal.ExitAll) {
        signal.signal = Signal.Exit;
        signal.entrySignalReferences = positions.filter((position) => !position.exited).map((position) => position.entrySignalReference);
      }
    });
  }

  private referencesPosition(signal: BacktestSignal, position: BacktesterPosition): boolean {
    return (
      signal.entrySignalReferences?.some((signalReference: SignalReference) => {
        return this.isSameSignalReference(signalReference, position.entrySignalReference);
      }) ?? false
    );
  }

  private isSameSignalReference(firstReference: SignalReference, secondReference: SignalReference): boolean {
    return firstReference.barIndex === secondReference.barIndex && firstReference.signalIndex === secondReference.signalIndex;
  }

  private exitPosition(
    position: BacktesterPosition,
    exitSignal: BacktestSignal,
    bar: Bar,
    commission: number,
    state: Required<BacktesterState>,
  ): void {
    this.applyPriceChange(position, exitSignal.price, state);
    state.profitWithCosts -= this.calcExitFee(position, exitSignal, commission);

    if (isTriggeredExitSignal(exitSignal.signal)) bar.backtest.signals.push(exitSignal);

    // remember which signal exited the position, for completeness as counterpart to entrySignalReference
    position.exitSignalReference = { barIndex: state.barIndex, signalIndex: bar.backtest.signals.indexOf(exitSignal) };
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
  private updateExistingPosition(position: BacktesterPosition, bar: Bar, bars: Bar[]): void {
    position.highestPrice = Math.max(position.highestPrice || 0, bar.prices.high);
    position.lowestPrice = Math.min(position.lowestPrice || Infinity, bar.prices.low);
    this.updateExistingPositionTrailingStopLoss(position, bars);
  }

  private updateExistingPositionTrailingStopLoss(position: BacktesterPosition, bars: Bar[]) {
    const trailingStopLoss: TrailingStopLoss | undefined =
      bars[position.entrySignalReference.barIndex].backtest.signals[position.entrySignalReference.signalIndex].positionExitTrigger?.tSl;

    if (trailingStopLoss) {
      const baseStopLoss: number = trailingStopLoss.stopLoss;

      if (position.entrySize > 0) {
        // long
        const baseSLPrice: number = position.highestPrice! * (1 - baseStopLoss);
        let newStopLossPrice: number = baseSLPrice;

        if (trailingStopLoss.percentOfProfit != null) {
          const absoluteProfit = position.highestPrice! - position.entryPrice;
          const profitToKeep = absoluteProfit * trailingStopLoss.percentOfProfit;
          const percentOfProfitSLPrice = position.entryPrice + profitToKeep;
          newStopLossPrice = Math.min(baseSLPrice, percentOfProfitSLPrice);
        }

        if (newStopLossPrice > position.stopLossPrice!) {
          position.stopLossPrice = newStopLossPrice;
        }
      } else {
        // short
        const baseSLPrice: number = position.lowestPrice! * (1 + baseStopLoss);
        let newStopLossPrice: number = baseSLPrice;

        if (trailingStopLoss.percentOfProfit != null) {
          const absoluteProfit = position.entryPrice - position.lowestPrice!;
          const profitToKeep = absoluteProfit * trailingStopLoss.percentOfProfit;
          const percentOfProfitSLPrice = position.entryPrice - profitToKeep;
          newStopLossPrice = Math.max(baseSLPrice, percentOfProfitSLPrice);
        }

        if (newStopLossPrice < position.stopLossPrice!) {
          position.stopLossPrice = newStopLossPrice;
        }
      }
    }
  }

  private addNewPositions(positions: BacktesterPosition[], bars: Bar[], barIndex: number): BacktestSignal[] {
    const entrySignals: BacktestSignal[] = [];

    bars[barIndex].backtest.signals.forEach((signal: BacktestSignal, signalIndex: number) => {
      if (!opensPosition(signal)) return;

      const entrySignalReference: SignalReference = { barIndex, signalIndex };

      const positionExists: boolean = positions.some((position) => {
        return this.isSameSignalReference(position.entrySignalReference, entrySignalReference);
      });

      if (!positionExists) {
        positions.push(this.createPosition(signal, bars, barIndex, signalIndex));
        entrySignals.push(signal);
      }
    });

    return entrySignals;
  }

  private calcEntryFee(signals: BacktestSignal[], commission: number): number {
    let totalEntryFee = 0;

    signals.forEach((signal: BacktestSignal) => {
      totalEntryFee += commission * signal.size!;
    });

    return totalEntryFee;
  }

  private calcFundingCost(positions: BacktesterPosition[], bar: Bar, barIndex: number): number {
    if (!bar.fundingRate) return 0;

    return positions
      .filter((position: BacktesterPosition) => position.entrySignalReference.barIndex !== barIndex)
      .reduce((fundingCost: number, position: BacktesterPosition) => {
        const valueAtOpen: number = position.entrySize * (1 + calcPriceChange(position.entryPrice, bar.prices.open));
        return fundingCost + bar.fundingRate * valueAtOpen;
      }, 0);
  }

  private calcPositionSize(positions: BacktesterPosition[]): number {
    return positions.reduce((acc: number, position: BacktesterPosition) => {
      return position.exited ? acc : acc + this.calcCurrentSize(position);
    }, 0);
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

  private calcVolatility(bars: Bar[], barIndex: number): number {
    const period = 14;
    const firstBarIndex: number = Math.max(1, barIndex - period + 1);
    let trueRangeSum: number = 0;
    let count: number = 0;

    for (let i = firstBarIndex; i <= barIndex; i++) {
      trueRangeSum += calcTrueRange(bars, i);
      count++;
    }

    const atr: number = count > 0 ? trueRangeSum / count : 0;
    return atr / bars[barIndex].prices.close; // normalized ATR as fraction of price
  }

  private createPosition(signal: BacktestSignal, bars: Bar[], barIndex: number, signalIndex: number): BacktesterPosition {
    const { takeProfit, stopLoss } = this.resolveTpSl(signal.positionExitTrigger?.tpSl, signal.positionExitTrigger?.tSl, bars, barIndex);

    this.assertParam({ takeProfit });
    this.assertParam({ stopLoss });
    this.assertParam({ percentOfProfit: signal.positionExitTrigger?.tSl?.percentOfProfit });
    const isLong: boolean = signal.signal === Signal.Buy;

    return {
      exited: false,
      entrySize: isLong ? signal.size! : -signal.size!,
      price: signal.price,
      entryPrice: signal.price,
      liquidationPrice: isLong ? 0 : signal.price * 2,
      takeProfitPrice: this.calcTakeProfitPrice(signal.price, takeProfit, signal.signal),
      stopLossPrice: this.calcStopLossPrice(signal.price, stopLoss, signal.signal),
      entrySignalReference: { barIndex, signalIndex },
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
    return position.entrySize > 0
      ? position.stopLossPrice! < position.liquidationPrice
      : position.stopLossPrice! > position.liquidationPrice;
  }

  private resolveTpSl(
    tpSl: TakeProfitStopLoss | undefined,
    tSl: TrailingStopLoss | undefined,
    bars: Bar[],
    barIndex: number,
  ): { takeProfit: number | undefined; stopLoss: number | undefined } {
    if (tpSl?.asVolatilityFactor) {
      const volatility: number = barIndex > 0 ? this.calcVolatility(bars, barIndex - 1) : 0; // completed bars only, so repeated evaluations of a bar agree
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
