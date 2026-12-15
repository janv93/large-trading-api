import { BacktestData, BacktestSignal, Bar, Signal, SignalReference, TakeProfitStopLoss, TrailingStopLoss, isCloseSignal } from '@shared';
import { BacktesterPosition, BacktesterState } from '@interfaces';
import Base from '../../base';
import { calcPriceChange, isForceCloseSignal } from '@utils';

export default class Backtester extends Base {
  /**
   * @param bars the bars up to and including the bar to calculate
   * @param state the open positions, the running profits and the index of the current bar; pass the same object for every bar of a ticker
   * @param commission commission of exchange, e.g. 0.0006 = 0.06%
   */
  public stepCalcBacktestPerformance(bars: Bar[], state: BacktesterState, commission: number): void {
    state.positions ??= [];
    state.profitWithCosts ??= 0;
    state.profitWithoutCosts ??= 0;
    state.barIndex ??= 0;

    const i: number = bars.length - 1;
    const bar: Bar = bars[i];

    // remove closed positions only when the next bar starts, because live runs a bar again on every tick, which would reopen positions opened in it, and the next bar charges its funding to them
    if (state.barIndex < i) {
      state.profitWithCosts -= this.calcFundingCost(state.positions, bars[i - 1], i - 1);
      state.positions = state.positions.filter((position) => !position.closed);
      state.barIndex = i;
    }

    this.replaceCloseAllSignals(state.positions, bar);

    state.positions.forEach((position: BacktesterPosition) => {
      if (position.closed) return;

      const closeSignal: Signal | undefined = this.getCloseSignal(position, bar);
      const profitChange: number = this.calcProfitChange(position, bar, closeSignal);
      state.profitWithCosts! += profitChange;
      state.profitWithoutCosts! += profitChange;

      if (closeSignal) {
        this.addForceCloseSignal(position, bar, closeSignal);
        this.setCloseSignalReference(position, bar, closeSignal, i);
        state.profitWithCosts! -= this.calcCloseFee(position, bar, closeSignal, commission);
        position.closed = true;
      } else {
        this.updateExistingPosition(position, bar, bars);
      }
    });

    const openedSignals: BacktestSignal[] = this.addNewPositions(state.positions, bars, i);
    state.profitWithCosts -= this.calcOpenFee(openedSignals, commission);
    const backtest: BacktestData = bar.backtest;
    backtest.profitWithCosts = state.profitWithCosts;
    backtest.profitWithoutCosts = state.profitWithoutCosts;
    backtest.openPositionSize = this.calcPositionSize(state.positions);
  }

  private getCloseSignal(position: BacktesterPosition, bar: Bar): Signal | undefined {
    const size: number = position.size;
    const isForceClose: boolean = this.isForceClose(position, bar);
    const closeBacktestSignal: BacktestSignal | undefined = this.findCloseBacktestSignal(position, bar);
    const closeSignal: Signal | undefined = closeBacktestSignal?.signal;

    if ((!isForceClose && !closeBacktestSignal) || size === 0) return undefined;

    const slPrice: number | undefined = position.stopLossPrice;
    const tpPrice: number | undefined = position.takeProfitPrice;
    const liquidationPrice: number = position.liquidationPrice;
    const isTpTrigger: boolean = this.isTakeProfitTrigger(position, bar);
    const isSlTrigger: boolean = this.isStopLossTrigger(position, bar);
    const isLiquidation: boolean = this.isLiquidation(position, bar);
    const forceCloseSignals: Signal[] = []; // all triggered close signals

    if (isSlTrigger) forceCloseSignals.push(Signal.StopLoss); // sl has precedence over liquidation because sl will always be triggered before liquidation
    if (isLiquidation) forceCloseSignals.push(Signal.Liquidation); // liquidation has precedence over take profit because we calculate with max loss, max risk, since intra-bar we can't determine which came first
    if (isTpTrigger) forceCloseSignals.push(Signal.TakeProfit);

    const forceCloseSignal: Signal | undefined = forceCloseSignals[0]; // take the first signal that was pushed, which will have precedence over the succeeding types

    if (!forceCloseSignal) return closeSignal;
    if (!closeBacktestSignal) return forceCloseSignal;

    if (forceCloseSignal && closeBacktestSignal) {
      const closePrice: number = closeBacktestSignal.price;
      let forceClosePrice: number;

      switch (forceCloseSignal) {
        case Signal.StopLoss:
          forceClosePrice = slPrice!;
          break;
        case Signal.Liquidation:
          forceClosePrice = liquidationPrice;
          break;
        case Signal.TakeProfit:
          forceClosePrice = tpPrice!;
          break;
      }

      if (size > 0) {
        // long
        return closePrice < forceClosePrice! ? closeSignal : forceCloseSignal; // again, take the price that would result in max loss, max risk
      } else {
        // short
        return closePrice > forceClosePrice! ? closeSignal : forceCloseSignal;
      }
    }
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
      if (signal.signal !== Signal.CloseAll) return;

      signal.signal = Signal.Close;
      signal.openSignalReferences = positions.filter((position) => !position.closed).map((position) => position.openSignalReference);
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

  private calcProfitChange(position: BacktesterPosition, bar: Bar, closeSignal: Signal | undefined): number {
    const lastPrice: number = position.price;
    const entryPrice: number = position.entryPrice;
    const entrySize: number = position.entrySize;
    const currentPrice: number = closeSignal ? this.getClosePrice(position, closeSignal, bar) : bar.prices.close;
    const diff: number = currentPrice - lastPrice;
    const change: number = diff / entryPrice;
    const profitChange: number = change * entrySize;
    return profitChange;
  }

  private addForceCloseSignal(position: BacktesterPosition, bar: Bar, closeSignal: Signal): void {
    if (!isForceCloseSignal(closeSignal)) return;

    const signals: BacktestSignal[] = bar.backtest.signals;
    const openSignalReference: SignalReference = position.openSignalReference;
    const closePrice: number = this.getClosePrice(position, closeSignal, bar);

    signals.push({
      signal: closeSignal,
      price: closePrice,
      openSignalReferences: [openSignalReference],
    });
  }

  // remember which signal closed the position, for completeness as counterpart to openSignalReference
  private setCloseSignalReference(position: BacktesterPosition, bar: Bar, closeSignal: Signal, barIndex: number): void {
    const signalIndex: number = bar.backtest.signals.findIndex((signal: BacktestSignal) => {
      return signal.signal === closeSignal && this.referencesPosition(signal, position);
    });

    position.closeSignalReference = { barIndex, signalIndex };
  }

  private calcCloseFee(position: BacktesterPosition, bar: Bar, closeSignal: Signal, commission: number): number {
    if (closeSignal === Signal.Liquidation) {
      return 0;
    } else {
      // first determine at which price the position was closed
      const entryPrice: number = position.entryPrice;
      const entrySize: number = position.entrySize;
      const currentPrice: number = this.getClosePrice(position, closeSignal, bar);
      const priceChange: number = calcPriceChange(entryPrice, currentPrice);
      // then determine the value of the closing trade
      const closeValue: number = entrySize * (1 + priceChange);
      // then calculate commission on that value
      const fee: number = commission * Math.abs(closeValue);
      return fee;
    }
  }

  // update size and price of existing position in case it was not closed
  private updateExistingPosition(position: BacktesterPosition, bar: Bar, bars: Bar[]): void {
    const entryPrice: number = position.entryPrice;
    const currentClose: number = bar.prices.close;
    const currentHigh: number = bar.prices.high;
    const currentLow: number = bar.prices.low;
    const priceChange: number = calcPriceChange(entryPrice, currentClose);

    if (position.size > 0) {
      // long
      position.size = position.entrySize * (1 + priceChange);
    } else {
      // short
      position.size = position.entrySize * (1 - priceChange);
    }

    position.price = currentClose;
    position.highestPrice = Math.max(position.highestPrice || 0, currentHigh);
    position.lowestPrice = Math.min(position.lowestPrice || Infinity, currentLow);
    this.updateExistingPositionTrailingStopLoss(position, bars);
  }

  private updateExistingPositionTrailingStopLoss(position: BacktesterPosition, bars: Bar[]) {
    const trailingStopLoss: TrailingStopLoss | undefined =
      bars[position.openSignalReference.barIndex].backtest.signals[position.openSignalReference.signalIndex].positionCloseTrigger?.tSl;

    if (trailingStopLoss) {
      const baseStopLoss: number = trailingStopLoss.stopLoss;
      const percentOfProfit: number | undefined = trailingStopLoss.percentOfProfit;

      if (position.size > 0) {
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
      if (isCloseSignal(signal.signal)) return;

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
      return position.closed ? acc : acc + position.size;
    }, 0);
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
    let size: number;
    let entrySize: number;
    let liquidationPrice: number;
    let takeProfitPrice: number | undefined;
    let stopLossPrice: number | undefined;

    if (signal.signal === Signal.Buy) {
      size = signalSize;
      entrySize = signalSize;
      liquidationPrice = 0;
      takeProfitPrice = this.calcTakeProfitPrice(signalPrice, takeProfit, signal.signal);
      stopLossPrice = this.calcStopLossPrice(signalPrice, stopLoss, signal.signal);
    } else if (signal.signal === Signal.Sell) {
      size = -signalSize;
      entrySize = -signalSize;
      liquidationPrice = signalPrice * 2;
      takeProfitPrice = this.calcTakeProfitPrice(signalPrice, takeProfit, signal.signal);
      stopLossPrice = this.calcStopLossPrice(signalPrice, stopLoss, signal.signal);
    }

    return {
      closed: false,
      size: size!,
      entrySize: entrySize!,
      price: signalPrice,
      entryPrice: signalPrice,
      liquidationPrice: liquidationPrice!,
      takeProfitPrice,
      stopLossPrice,
      openSignalReference,
    };
  }

  private getClosePrice(position: BacktesterPosition, closeSignal: Signal, bar: Bar): number {
    let currentPrice: number;

    switch (closeSignal) {
      case Signal.Close:
        currentPrice = this.findCloseBacktestSignal(position, bar)!.price;
        break;
      case Signal.Liquidation:
        currentPrice = position.liquidationPrice;
        break;
      case Signal.StopLoss:
        currentPrice = position.stopLossPrice!;
        break;
      case Signal.TakeProfit:
        currentPrice = position.takeProfitPrice!;
        break;
    }

    return currentPrice!;
  }

  // check if liquidation or close trigger
  private isForceClose(position: BacktesterPosition, bar: Bar): boolean {
    const isLiquidation: boolean = this.isLiquidation(position, bar);
    const isCloseTrigger: boolean = this.isCloseTrigger(position, bar);
    return isLiquidation || isCloseTrigger;
  }

  private isLiquidation(position: BacktesterPosition, bar: Bar): boolean {
    const size: number = position.size;
    const liquidationPrice: number = position.liquidationPrice;
    const currentHigh: number = bar.prices.high;
    const currentLow: number = bar.prices.low;

    if (size > 0) {
      // long
      return currentLow <= liquidationPrice; // for now, without leverage, long liquidation cannot be triggered (except weird cases like negative prices on oil, will not consider that)
    } else if (size < 0) {
      //short
      return currentHigh >= liquidationPrice;
    } else {
      return false;
    }
  }

  private isCloseTrigger(position: BacktesterPosition, bar: Bar): boolean {
    const isTpSlTrigger: boolean = this.isTpSlTrigger(position, bar);
    return isTpSlTrigger;
  }

  private isTpSlTrigger(position: BacktesterPosition, bar: Bar): boolean {
    const isTpTrigger: boolean = this.isTakeProfitTrigger(position, bar);
    const isSlTrigger: boolean = this.isStopLossTrigger(position, bar);
    return isTpTrigger || isSlTrigger;
  }

  private isTakeProfitTrigger(position: BacktesterPosition, bar: Bar): boolean {
    const takeProfitPrice: number | undefined = position.takeProfitPrice;
    if (!takeProfitPrice) return false;

    const size: number = position.size;
    const currentHigh: number = bar.prices.high;
    const currentLow: number = bar.prices.low;

    if (size > 0) {
      // long
      return takeProfitPrice !== undefined && currentHigh > takeProfitPrice;
    } else if (size < 0) {
      // short
      return takeProfitPrice !== undefined && currentLow < takeProfitPrice;
    }

    return false;
  }

  private isStopLossTrigger(position: BacktesterPosition, bar: Bar): boolean {
    const stopLossPrice: number | undefined = position.stopLossPrice;
    if (!stopLossPrice) return false;

    const size: number = position.size;
    const currentHigh: number = bar.prices.high;
    const currentLow: number = bar.prices.low;

    if (size > 0) {
      // long
      return stopLossPrice !== undefined && currentLow < stopLossPrice;
    } else if (size < 0) {
      // short
      return stopLossPrice !== undefined && currentHigh > stopLossPrice;
    }

    return false;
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
