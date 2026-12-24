import { BacktestSignal, Signal, SignalReference, TrailingStopLoss } from '@shared';

export default class Positions {
  public count = 0;
  public readonly entrySizes: number[] = []; // size at entry, does not change - positive means long, negative short
  public readonly entryPrices: number[] = [];
  public readonly currentPrices: number[] = [];
  public readonly highestPrices: number[] = []; // starts at 0 because we can't evaluate intra bar if the high was reached after the entryPrice
  public readonly lowestPrices: number[] = []; // starts at Infinity for the same reason
  public readonly liquidationPrices: number[] = [];
  public readonly takeProfitPrices: number[] = [];
  public readonly stopLossPrices: number[] = [];
  public readonly trailingStopLosses: number[] = [];
  public readonly percentsOfProfit: number[] = [];
  public readonly entryBarIndices: number[] = [];
  public readonly entrySignalIndices: number[] = [];
  public readonly exitBarIndices: number[] = [];
  public readonly exitSignalIndices: number[] = [];

  public isExited(i: number): boolean {
    return !Number.isNaN(this.exitBarIndices[i]);
  }

  public hasTrailingStopLoss(i: number): boolean {
    return !Number.isNaN(this.trailingStopLosses[i]);
  }

  public hasPosition(entrySignalReference: SignalReference): boolean {
    for (let i = 0; i < this.count; i++) {
      if (this.hasEntrySignal(i, entrySignalReference)) return true;
    }

    return false;
  }

  public isReferencedBy(i: number, exitSignal: BacktestSignal): boolean {
    return exitSignal.entrySignalReferences?.some((reference) => this.hasEntrySignal(i, reference)) ?? false;
  }

  public getEntrySignalReference(i: number): SignalReference {
    return { barIndex: this.entryBarIndices[i], signalIndex: this.entrySignalIndices[i] };
  }

  public getActiveEntrySignalReferences(): SignalReference[] {
    const references: SignalReference[] = [];

    for (let i = 0; i < this.count; i++) {
      if (!this.isExited(i)) references.push(this.getEntrySignalReference(i));
    }

    return references;
  }

  public add(
    signal: BacktestSignal,
    entrySignalReference: SignalReference,
    takeProfitPrice: number | undefined,
    stopLossPrice: number | undefined,
  ): void {
    const i: number = this.count++;
    const isLong: boolean = signal.signal === Signal.Buy;
    const tSl: TrailingStopLoss | undefined = signal.positionExitTrigger?.tSl;
    this.entrySizes[i] = isLong ? signal.size! : -signal.size!;
    this.entryPrices[i] = signal.price;
    this.currentPrices[i] = signal.price;
    this.highestPrices[i] = 0;
    this.lowestPrices[i] = Infinity;
    this.liquidationPrices[i] = isLong ? 0 : signal.price * 2;
    this.takeProfitPrices[i] = takeProfitPrice ?? NaN;
    this.stopLossPrices[i] = stopLossPrice ?? NaN;
    this.trailingStopLosses[i] = tSl?.stopLoss ?? NaN;
    this.percentsOfProfit[i] = tSl?.percentOfProfit ?? NaN;
    this.entryBarIndices[i] = entrySignalReference.barIndex;
    this.entrySignalIndices[i] = entrySignalReference.signalIndex;
    this.exitBarIndices[i] = NaN;
    this.exitSignalIndices[i] = NaN;
  }

  public exit(i: number, exitSignalReference: SignalReference): void {
    this.exitBarIndices[i] = exitSignalReference.barIndex;
    this.exitSignalIndices[i] = exitSignalReference.signalIndex;
  }

  public removeExited(): void {
    let activeCount = 0;

    for (let i = 0; i < this.count; i++) {
      if (this.isExited(i)) continue;
      if (activeCount < i) this.move(i, activeCount);
      activeCount++;
    }

    this.count = activeCount;
  }

  private move(from: number, to: number): void {
    const columns: number[][] = [
      this.entrySizes,
      this.entryPrices,
      this.currentPrices,
      this.highestPrices,
      this.lowestPrices,
      this.liquidationPrices,
      this.takeProfitPrices,
      this.stopLossPrices,
      this.trailingStopLosses,
      this.percentsOfProfit,
      this.entryBarIndices,
      this.entrySignalIndices,
      this.exitBarIndices,
      this.exitSignalIndices,
    ];

    for (const column of columns) column[to] = column[from];
  }

  private hasEntrySignal(i: number, { barIndex, signalIndex }: SignalReference): boolean {
    return this.entryBarIndices[i] === barIndex && this.entrySignalIndices[i] === signalIndex;
  }
}
