import { BacktestSignal, Bar, Signal, SignalReference, TakeProfitStopLoss, TrailingStopLoss, isCloseSignal } from '@shared';
import { BacktesterPosition, BacktesterState } from '@interfaces';
import Base from '../../base';
import { calcPriceChange, isTriggeredCloseSignal } from '@utils';

export default class Backtester extends Base {
  /**
   * @param bars the bars up to and including the bar to calculate
   * @param state the open positions, the running profits and the index of the current bar; pass the same object for every bar of a ticker
   * @param commission commission of exchange, e.g. 0.0006 = 0.06%
   */
  public stepCalcBacktestPerformance(bars: Bar[], state: BacktesterState, commission: number): void {
    this.initState(state);

    const i: number = bars.length - 1;
    const bar: Bar = bars[i];

    if (state.barIndex < i) this.updateStateForNewBar(bars, i, state);

    this.replaceCloseAllSignals(state.positions, bar);
    this.closePositionsBeforeBarClose(bar, commission, state);
    this.updateTrailingStopLosses(bar, bars, state);

    const openedSignals: BacktestSignal[] = this.addNewPositions(state.positions, bars, i);
    state.profitWithCosts -= this.calcOpenFee(openedSignals, commission);

    this.closePositionsAtBarClose(bar, commission, state);
    this.applyPriceChangeToOpenPositions(bar, state);
    this.updateBarFromState(bar, state);
  }

  private initState(state: BacktesterState): asserts state is Required<BacktesterState> {
    state.positions ??= [];
    state.profitWithCosts ??= 0;
    state.profitWithoutCosts ??= 0;
    state.barIndex ??= 0;
  }

  // remove closed positions only when the next bar starts, because live runs a bar again on every tick, which would reopen positions opened in it, and the next bar charges its funding to them
  private updateStateForNewBar(bars: Bar[], barIndex: number, state: Required<BacktesterState>): void {
    state.profitWithCosts -= this.calcFundingCost(state.positions, bars[barIndex - 1], barIndex - 1);
    state.positions = state.positions.filter((position) => !position.closed);
    state.barIndex = barIndex;
  }

  private closePositionsBeforeBarClose(bar: Bar, commission: number, state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.closed)
      .forEach((position: BacktesterPosition) => {
        const closeSignal: BacktestSignal | undefined =
          this.getCloseSignalAtBarOpen(position, bar.prices.open) ?? this.getCloseSignalWithinBar(position, bar);

        if (closeSignal) this.closePosition(position, closeSignal, bar, commission, state);
      });
  }

  private updateTrailingStopLosses(bar: Bar, bars: Bar[], state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.closed)
      .forEach((position: BacktesterPosition) => this.updateExistingPosition(position, bar, bars));
  }

  private closePositionsAtBarClose(bar: Bar, commission: number, state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.closed)
      .forEach((position: BacktesterPosition) => {
        const closeSignal: BacktestSignal | undefined = this.getCloseSignalAtBarClose(position, bar.prices.close);

        if (closeSignal) this.closePosition(position, closeSignal, bar, commission, state);
      });
  }

  private applyPriceChangeToOpenPositions(bar: Bar, state: Required<BacktesterState>): void {
    state.positions
      .filter((position) => !position.closed)
      .forEach((position: BacktesterPosition) => this.applyPriceChange(position, bar.prices.close, state));
  }

  private updateBarFromState(bar: Bar, state: Required<BacktesterState>): void {
    bar.backtest.profitWithCosts = state.profitWithCosts;
    bar.backtest.profitWithoutCosts = state.profitWithoutCosts;
    bar.backtest.openPositionSize = this.calcPositionSize(state.positions);
  }

  private getCloseSignalAtBarOpen(position: BacktesterPosition, open: number): BacktestSignal | undefined {
    if (this.isLiquidation(position, open, open)) {
      return this.createTriggeredCloseSignal(position, Signal.Liquidation, position.liquidationPrice);
    }

    const triggeredCloseSignal: BacktestSignal | undefined = this.getTriggeredCloseSignal(position, open, open);

    return triggeredCloseSignal && { ...triggeredCloseSignal, price: open };
  }

  private getCloseSignalWithinBar(position: BacktesterPosition, bar: Bar): BacktestSignal | undefined {
    const closeSignal: BacktestSignal | undefined = this.findCloseBacktestSignal(position, bar);
    const triggeredCloseSignal: BacktestSignal | undefined = this.getTriggeredCloseSignal(position, bar.prices.low, bar.prices.high);

    if (!triggeredCloseSignal) return closeSignal;
    if (!closeSignal) return triggeredCloseSignal;

    if (position.entrySize > 0) {
      // long
      return closeSignal.price < triggeredCloseSignal.price ? closeSignal : triggeredCloseSignal; // again, take the price that would result in max loss, max risk
    } else {
      // short
      return closeSignal.price > triggeredCloseSignal.price ? closeSignal : triggeredCloseSignal;
    }
  }

  private getCloseSignalAtBarClose(position: BacktesterPosition, close: number): BacktestSignal | undefined {
    return this.getTriggeredCloseSignal(position, close, close);
  }

  private getTriggeredCloseSignal(position: BacktesterPosition, low: number, high: number): BacktestSignal | undefined {
    if (this.isStopLossTrigger(position, low, high)) {
      // sl has precedence over liquidation because sl will always be triggered before liquidation
      return this.createTriggeredCloseSignal(position, Signal.StopLoss, position.stopLossPrice!);
    }

    if (this.isLiquidation(position, low, high)) {
      // liquidation has precedence over take profit because we calculate with max loss, max risk, since intra-bar we can't determine which came first
      return this.createTriggeredCloseSignal(position, Signal.Liquidation, position.liquidationPrice);
    }

    if (this.isTakeProfitTrigger(position, low, high)) {
      return this.createTriggeredCloseSignal(position, Signal.TakeProfit, position.takeProfitPrice!);
    }

    return undefined;
  }

  private createTriggeredCloseSignal(position: BacktesterPosition, signal: Signal, price: number): BacktestSignal {
    return { signal, price, openSignalReferences: [position.openSignalReference] };
  }

  private findCloseBacktestSignal(position: BacktesterPosition, bar: Bar): BacktestSignal | undefined {
    return bar.backtest.signals.find((signal: BacktestSignal) => {
      if (signal.signal === Signal.Close) {
        return this.referencesPosition(signal, position);
      }
    });
  }

  private replaceCloseAllSignals(positions: BacktesterPosition[], bar: Bar): void {
    bar.backtest.signals.forEach((signal: BacktestSignal) => {
      if (signal.signal === Signal.CloseAll) {
        signal.signal = Signal.Close;
        signal.openSignalReferences = positions.filter((position) => !position.closed).map((position) => position.openSignalReference);
      }
    });
  }

  private referencesPosition(signal: BacktestSignal, position: BacktesterPosition): boolean {
    return (
      signal.openSignalReferences?.some((signalReference: SignalReference) => {
        return this.isSameSignalReference(signalReference, position.openSignalReference);
      }) ?? false
    );
  }

  private isSameSignalReference(first: SignalReference, second: SignalReference): boolean {
    return first.barIndex === second.barIndex && first.signalIndex === second.signalIndex;
  }

  private closePosition(
    position: BacktesterPosition,
    closeSignal: BacktestSignal,
    bar: Bar,
    commission: number,
    state: Required<BacktesterState>,
  ): void {
    this.applyPriceChange(position, closeSignal.price, state);
    state.profitWithCosts -= this.calcCloseFee(position, closeSignal, commission);

    if (isTriggeredCloseSignal(closeSignal.signal)) bar.backtest.signals.push(closeSignal);

    // remember which signal closed the position, for completeness as counterpart to openSignalReference
    position.closeSignalReference = { barIndex: state.barIndex, signalIndex: bar.backtest.signals.indexOf(closeSignal) };
    position.closed = true;
  }

  private applyPriceChange(position: BacktesterPosition, price: number, state: Required<BacktesterState>): void {
    const profitChange: number = ((price - position.price) / position.entryPrice) * position.entrySize;
    state.profitWithCosts += profitChange;
    state.profitWithoutCosts += profitChange;
    position.price = price;
  }

  private calcCloseFee(position: BacktesterPosition, closeSignal: BacktestSignal, commission: number): number {
    if (closeSignal.signal === Signal.Liquidation) {
      return 0;
    } else {
      // first determine at which price the position was closed
      const priceChange: number = calcPriceChange(position.entryPrice, closeSignal.price);
      // then determine the value of the closing trade
      const closeValue: number = position.entrySize * (1 + priceChange);
      // then calculate commission on that value
      const fee: number = commission * Math.abs(closeValue);
      return fee;
    }
  }

  // update highest and lowest price and trailing stop loss of existing position in case it was not closed
  private updateExistingPosition(position: BacktesterPosition, bar: Bar, bars: Bar[]): void {
    position.highestPrice = Math.max(position.highestPrice || 0, bar.prices.high);
    position.lowestPrice = Math.min(position.lowestPrice || Infinity, bar.prices.low);
    this.updateExistingPositionTrailingStopLoss(position, bars);
  }

  private updateExistingPositionTrailingStopLoss(position: BacktesterPosition, bars: Bar[]) {
    const trailingStopLoss: TrailingStopLoss | undefined =
      bars[position.openSignalReference.barIndex].backtest.signals[position.openSignalReference.signalIndex].positionCloseTrigger?.tSl;

    if (trailingStopLoss) {
      const baseStopLoss: number = trailingStopLoss.stopLoss;
      const percentOfProfit: number | undefined = trailingStopLoss.percentOfProfit;

      if (position.entrySize > 0) {
        // long
        const baseSLPrice: number = position.highestPrice! * (1 - baseStopLoss);
        let newStopLossPrice: number = baseSLPrice;

        if (percentOfProfit != null) {
          const absoluteProfit = position.highestPrice! - position.entryPrice;
          const profitToKeep = absoluteProfit * percentOfProfit;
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

        if (percentOfProfit != null) {
          const absoluteProfit = position.entryPrice - position.lowestPrice!;
          const profitToKeep = absoluteProfit * percentOfProfit;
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
    const signals: BacktestSignal[] = bars[barIndex].backtest.signals;
    const openedSignals: BacktestSignal[] = [];

    signals.forEach((signal: BacktestSignal, signalIndex: number) => {
      if (isCloseSignal(signal.signal) || signal.size === 0) return;

      const openSignalReference: SignalReference = { barIndex, signalIndex };

      const positionExists: boolean = positions.some((position) => {
        return this.isSameSignalReference(position.openSignalReference, openSignalReference);
      });

      if (!positionExists) {
        positions.push(this.createPosition(signal, bars, barIndex, signalIndex));
        openedSignals.push(signal);
      }
    });

    return openedSignals;
  }

  private calcOpenFee(signals: BacktestSignal[], commission: number): number {
    let totalOpenFee = 0;

    signals.forEach((signal: BacktestSignal) => {
      totalOpenFee += commission * signal.size!;
    });

    return totalOpenFee;
  }

  private calcFundingCost(positions: BacktesterPosition[], bar: Bar, barIndex: number): number {
    if (!bar.fundingRate) return 0;

    return positions.reduce((fundingCost: number, position: BacktesterPosition) => {
      if (position.openSignalReference.barIndex === barIndex) return fundingCost;
      const valueAtOpen: number = position.entrySize * (1 + calcPriceChange(position.entryPrice, bar.prices.open));
      return fundingCost + bar.fundingRate * valueAtOpen;
    }, 0);
  }

  private calcPositionSize(positions: BacktesterPosition[]): number {
    return positions.reduce((acc: number, position: BacktesterPosition) => {
      return position.closed ? acc : acc + this.calcCurrentSize(position);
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
    const start: number = Math.max(1, barIndex - period + 1);
    let atrSum: number = 0;
    let count: number = 0;

    for (let i = start; i <= barIndex; i++) {
      const high: number = bars[i].prices.high;
      const low: number = bars[i].prices.low;
      const prevClose: number = bars[i - 1].prices.close;
      atrSum += Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
      count++;
    }

    const atr: number = count > 0 ? atrSum / count : 0;
    return atr / bars[barIndex].prices.close; // normalized ATR as fraction of price
  }

  private createPosition(signal: BacktestSignal, bars: Bar[], barIndex: number, signalIndex: number): BacktesterPosition {
    const signalSize: number = signal.size!;
    const signalPrice: number = signal.price;
    const tpSl: TakeProfitStopLoss | undefined = signal.positionCloseTrigger?.tpSl;
    const tSl: TrailingStopLoss | undefined = signal.positionCloseTrigger?.tSl;

    const { takeProfit, stopLoss } = this.resolveTpSl(tpSl, tSl, bars, barIndex);

    this.assertParam({ takeProfit });
    this.assertParam({ stopLoss });
    this.assertParam({ percentOfProfit: tSl?.percentOfProfit });
    const openSignalReference: SignalReference = { barIndex, signalIndex };
    let entrySize: number;
    let liquidationPrice: number;
    let takeProfitPrice: number | undefined;
    let stopLossPrice: number | undefined;

    if (signal.signal === Signal.Buy) {
      entrySize = signalSize;
      liquidationPrice = 0;
      takeProfitPrice = this.calcTakeProfitPrice(signalPrice, takeProfit, signal.signal);
      stopLossPrice = this.calcStopLossPrice(signalPrice, stopLoss, signal.signal);
    } else if (signal.signal === Signal.Sell) {
      entrySize = -signalSize;
      liquidationPrice = signalPrice * 2;
      takeProfitPrice = this.calcTakeProfitPrice(signalPrice, takeProfit, signal.signal);
      stopLossPrice = this.calcStopLossPrice(signalPrice, stopLoss, signal.signal);
    }

    return {
      closed: false,
      entrySize: entrySize!,
      price: signalPrice,
      entryPrice: signalPrice,
      liquidationPrice: liquidationPrice!,
      takeProfitPrice,
      stopLossPrice,
      openSignalReference,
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

  private calcTakeProfitPrice(entryPrice: number, takeProfit: number | undefined, signal: Signal.Buy | Signal.Sell): number | undefined {
    if (takeProfit === undefined) return undefined;
    return signal === Signal.Buy ? entryPrice * (1 + takeProfit) : entryPrice * (1 - takeProfit);
  }

  private calcStopLossPrice(entryPrice: number, stopLoss: number | undefined, signal: Signal.Buy | Signal.Sell): number | undefined {
    if (stopLoss === undefined) return undefined;
    return signal === Signal.Buy ? entryPrice * (1 - stopLoss) : entryPrice * (1 + stopLoss);
  }

  private assertParam(param: Record<string, number | undefined>): void {
    const [name, value] = Object.entries(param)[0];
    if (value !== undefined && isNaN(value)) throw new Error(`${name} is NaN`);
  }
}
