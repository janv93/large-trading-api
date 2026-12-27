import {
  AlpacaFeed,
  BacktestSignal,
  BarCandlestickPatterns,
  BarPrices,
  Exchange,
  ExchangeSymbol,
  MarketStructureStats,
  PivotPoint,
  RsiDivergenceData,
  Timeframe,
  TrendLine,
} from './interfaces';

export class NumberColumn {
  private values: Float64Array = new Float64Array();

  constructor(
    private readonly bars: Bars,
    public readonly name: string,
    public readonly period?: number,
  ) {}

  public get isEmpty(): boolean {
    return this.values.length === 0;
  }

  public has(i: number): boolean {
    return i <= this.bars.index && Number.isFinite(this.values[i]);
  }

  public at(i: number): number {
    const value: number = this.values[i];
    if (i > this.bars.index || !Number.isFinite(value)) throw this.createReadError(i);
    return value;
  }

  public slice(startIndex: number, endIndex: number): number[] {
    const values: number[] = [];
    for (let i = startIndex; i < endIndex; i++) values.push(this.at(i));
    return values;
  }

  public set(i: number, value: number): void {
    if (i > this.bars.index) throw new RangeError(`${this.name} cannot be set for bar ${i} at bar ${this.bars.index}`);
    if (i >= this.values.length) this.values = this.getExtendedValues(this.bars.getExtendedColumnLength(this.values.length));
    const isChanged: boolean = value !== this.values[i];
    this.values[i] = value;
    if (isChanged) this.bars.reportChange(i);
  }

  public getValues(): Readonly<Float64Array> {
    const values: Float64Array =
      this.values.length < this.bars.lengthAtIndex ? this.getExtendedValues(this.bars.lengthAtIndex) : this.values;
    return values.subarray(0, this.bars.lengthAtIndex);
  }

  public setValues(values: Float64Array): void {
    this.values = values;
  }

  public copyFrom(sourceColumn: NumberColumn, sourceIndices: number[], targetIndices: number[]): void {
    const sourceValues: Float64Array = sourceColumn.getValues();
    this.values = this.getValues();

    sourceIndices.forEach((sourceIndex, i) => {
      this.values[targetIndices[i]] = sourceValues[sourceIndex];
    });
  }

  public getChangedIndices(previousColumn: NumberColumn): number[] {
    if (this.isEmpty && previousColumn.isEmpty) return [];

    const values: Float64Array = this.getValues();
    const previousValues: Float64Array = previousColumn.getValues();
    const changedIndices: number[] = [];

    for (let i = 0; i < values.length; i++) {
      if (!Object.is(values[i], previousValues[i])) changedIndices.push(i);
    }

    return changedIndices;
  }

  private createReadError(i: number): RangeError {
    return new RangeError(`${this.name} cannot be read for bar ${i} at bar ${this.bars.index}`);
  }

  private getExtendedValues(length: number): Float64Array {
    const extendedValues = new Float64Array(length);
    extendedValues.set(this.values);
    extendedValues.fill(NaN, this.values.length);
    return extendedValues;
  }
}

export class NumberColumnsByPeriod extends Map<number, NumberColumn> {
  constructor(
    private readonly bars: Bars,
    public readonly name: string,
  ) {
    super();
  }

  public getOrAdd(period: number): NumberColumn {
    const existingColumn: NumberColumn | undefined = this.get(period);
    if (existingColumn) return existingColumn;

    const addedColumn = new NumberColumn(this.bars, this.name, period);
    this.set(period, addedColumn);
    return addedColumn;
  }
}

export class ObjectColumn<T> {
  private readonly objects = new Map<number, T>();

  constructor(
    private readonly bars: Bars,
    public readonly name: string,
  ) {}

  public get(i: number): Readonly<T> | undefined {
    if (i > this.bars.index) throw new RangeError(`${this.name} cannot be read for bar ${i} at bar ${this.bars.index}`);
    return this.objects.get(i);
  }

  public set(i: number, object: T): void {
    if (i > this.bars.index) throw new RangeError(`${this.name} cannot be set for bar ${i} at bar ${this.bars.index}`);
    this.objects.set(i, object);
    this.bars.reportChange(i);
  }

  public getIndices(): number[] {
    return [...this.objects.keys()].filter((i) => i <= this.bars.index).sort((a, b) => a - b);
  }

  public getEntries(): [number, T][] {
    return [...this.objects];
  }

  public copyFrom(sourceColumn: ObjectColumn<T>, sourceIndices: number[], targetIndices: number[]): void {
    sourceIndices.forEach((sourceIndex, i) => {
      const object: T | undefined = sourceColumn.get(sourceIndex);
      if (object !== undefined) this.set(targetIndices[i], object);
    });
  }

  public getChangedIndices(previousColumn: ObjectColumn<T>): number[] {
    const changedIndices: number[] = [];

    this.objects.forEach((object, i) => {
      const previousObject: T | undefined = previousColumn.objects.get(i);
      const isSame: boolean = object === previousObject || JSON.stringify(object) === JSON.stringify(previousObject);
      if (!isSame) changedIndices.push(i);
    });

    return changedIndices;
  }
}

export class Bars implements ExchangeSymbol {
  public readonly openTimes: NumberColumn = new NumberColumn(this, 'openTimes');
  public readonly openPrices: NumberColumn = new NumberColumn(this, 'openPrices');
  public readonly highPrices: NumberColumn = new NumberColumn(this, 'highPrices');
  public readonly lowPrices: NumberColumn = new NumberColumn(this, 'lowPrices');
  public readonly closePrices: NumberColumn = new NumberColumn(this, 'closePrices');
  public readonly volumes: NumberColumn = new NumberColumn(this, 'volumes');
  public readonly tradeCounts: NumberColumn = new NumberColumn(this, 'tradeCounts');
  public readonly fundingRates: NumberColumn = new NumberColumn(this, 'fundingRates');
  public readonly profitsWithCosts: NumberColumn = new NumberColumn(this, 'profitsWithCosts'); // calculated profit at current bar
  public readonly profitsWithoutCosts: NumberColumn = new NumberColumn(this, 'profitsWithoutCosts');
  public readonly activePositionSizes: NumberColumn = new NumberColumn(this, 'activePositionSizes'); // calculated position size active at current bar
  public readonly rsis: NumberColumn = new NumberColumn(this, 'rsis');
  public readonly averageGains: NumberColumn = new NumberColumn(this, 'averageGains');
  public readonly averageLosses: NumberColumn = new NumberColumn(this, 'averageLosses');
  public readonly macdLines: NumberColumn = new NumberColumn(this, 'macdLines');
  public readonly macdSignals: NumberColumn = new NumberColumn(this, 'macdSignals');
  public readonly macdHistograms: NumberColumn = new NumberColumn(this, 'macdHistograms');
  public readonly upperBollingerBands: NumberColumn = new NumberColumn(this, 'upperBollingerBands');
  public readonly middleBollingerBands: NumberColumn = new NumberColumn(this, 'middleBollingerBands');
  public readonly lowerBollingerBands: NumberColumn = new NumberColumn(this, 'lowerBollingerBands');
  public readonly atrs: NumberColumn = new NumberColumn(this, 'atrs');
  public readonly emas: NumberColumnsByPeriod = new NumberColumnsByPeriod(this, 'emas');
  public readonly smas: NumberColumnsByPeriod = new NumberColumnsByPeriod(this, 'smas');
  public readonly signals: ObjectColumn<BacktestSignal[]> = new ObjectColumn(this, 'signals'); // allow multiple independent signals for multiple independent positions
  public readonly pivotPoints: ObjectColumn<PivotPoint> = new ObjectColumn(this, 'pivotPoints');
  public readonly marketStructures: ObjectColumn<MarketStructureStats> = new ObjectColumn(this, 'marketStructures');
  public readonly trendLines: ObjectColumn<TrendLine[]> = new ObjectColumn(this, 'trendLines'); // trend lines that start from this bar
  public readonly trendLineBreakthroughs: ObjectColumn<TrendLine[]> = new ObjectColumn(this, 'trendLineBreakthroughs'); // trend lines that break through this bar
  public readonly rsiDivergences: ObjectColumn<RsiDivergenceData> = new ObjectColumn(this, 'rsiDivergences');
  public readonly candlestickPatterns: ObjectColumn<BarCandlestickPatterns> = new ObjectColumn(this, 'candlestickPatterns');
  public readonly exchange: Exchange;
  public readonly symbol: string;
  public readonly feed?: AlpacaFeed;
  public index: number;

  public readonly objectColumns: ObjectColumn<any>[] = [
    this.signals,
    this.pivotPoints,
    this.marketStructures,
    this.trendLines,
    this.trendLineBreakthroughs,
    this.rsiDivergences,
    this.candlestickPatterns,
  ];

  private readonly columnsWithoutPeriod: NumberColumn[] = [
    this.openTimes,
    this.openPrices,
    this.highPrices,
    this.lowPrices,
    this.closePrices,
    this.volumes,
    this.tradeCounts,
    this.fundingRates,
    this.profitsWithCosts,
    this.profitsWithoutCosts,
    this.activePositionSizes,
    this.rsis,
    this.averageGains,
    this.averageLosses,
    this.macdLines,
    this.macdSignals,
    this.macdHistograms,
    this.upperBollingerBands,
    this.middleBollingerBands,
    this.lowerBollingerBands,
    this.atrs,
  ];

  private readonly columnsByPeriod: NumberColumnsByPeriod[] = [this.emas, this.smas];
  private changeCallbacks: ((index: number) => void)[] = [];

  constructor(
    { exchange, symbol, feed }: ExchangeSymbol,
    public readonly timeframe: Timeframe,
    private totalLength: number = 0,
  ) {
    this.exchange = exchange;
    this.symbol = symbol;
    this.feed = feed;
    this.index = totalLength - 1;
  }

  public get lengthAtIndex(): number {
    return this.index + 1;
  }

  public get numberColumns(): NumberColumn[] {
    return [...this.columnsWithoutPeriod, ...this.columnsByPeriod.flatMap((columns) => [...columns.values()])];
  }

  public addChangeCallback(callback: (index: number) => void): void {
    this.changeCallbacks.push(callback);
  }

  public deleteChangeCallback(callback: (index: number) => void): void {
    this.changeCallbacks = this.changeCallbacks.filter((c) => c !== callback);
  }

  public reportChange(index: number): void {
    for (const callback of this.changeCallbacks) callback(index);
  }

  public getExtendedColumnLength(currentLength: number): number {
    return Math.max(this.totalLength, 2 * currentLength);
  }

  public restart(): void {
    this.index = -1;
  }

  public next(): boolean {
    if (this.lengthAtIndex === this.totalLength) return false;
    this.index++;
    return true;
  }

  public getIndices(): number[] {
    return Array.from({ length: this.lengthAtIndex }, (_value, i) => i);
  }

  public add(openTime: number, prices: BarPrices, volume: number, tradeCount?: number): void {
    this.index = this.totalLength++;
    this.openTimes.set(this.index, openTime);
    this.setPrices(this.index, prices);
    this.volumes.set(this.index, volume);
    if (tradeCount !== undefined) this.tradeCounts.set(this.index, tradeCount);
    this.fundingRates.set(this.index, 0);
  }

  public addFrom(bars: Bars, i: number): void {
    const tradeCount: number | undefined = bars.tradeCounts.has(i) ? bars.tradeCounts.at(i) : undefined;
    this.add(bars.openTimes.at(i), bars.getPrices(i), bars.volumes.at(i), tradeCount);
    this.fundingRates.set(this.index, bars.fundingRates.at(i));
  }

  public append(bars: Bars): void {
    const startIndex: number = this.totalLength;
    this.totalLength += bars.lengthAtIndex;
    this.index = this.totalLength - 1;

    bars.numberColumns.forEach((column) => {
      if (column.isEmpty) return;
      const extendedColumn: NumberColumn = this.getOrAddNumberColumn(column.name, column.period);
      column.getValues().forEach((value, i) => extendedColumn.set(startIndex + i, value));
    });

    bars.objectColumns.forEach((column, columnIndex) => {
      column.getEntries().forEach(([i, object]) => this.objectColumns[columnIndex].set(startIndex + i, object));
    });
  }

  public getPrices(i: number): BarPrices {
    return { open: this.openPrices.at(i), close: this.closePrices.at(i), high: this.highPrices.at(i), low: this.lowPrices.at(i) };
  }

  public setPrices(i: number, { open, close, high, low }: BarPrices): void {
    this.openPrices.set(i, open);
    this.closePrices.set(i, close);
    this.highPrices.set(i, high);
    this.lowPrices.set(i, low);
  }

  public getSignals(i: number): readonly BacktestSignal[] {
    return this.signals.get(i) ?? [];
  }

  public addSignal(signal: BacktestSignal): void {
    this.signals.set(this.index, [...this.getSignals(this.index), signal]);
  }

  public getOrAddNumberColumn(name: string, period?: number): NumberColumn {
    const column: NumberColumn | undefined =
      period === undefined
        ? this.columnsWithoutPeriod.find((c) => c.name === name)
        : this.columnsByPeriod.find((columns) => columns.name === name)?.getOrAdd(period);

    if (!column) throw new Error(`Bars have no number column ${name}`);
    return column;
  }

  public getNewestBars(newestBarCount: number): Bars {
    return this.lengthAtIndex > newestBarCount ? this.getBarsFrom(this.lengthAtIndex - newestBarCount) : this;
  }

  public getBarsSince(startTime: number): Bars {
    let firstIndex = 0;
    while (firstIndex < this.lengthAtIndex && this.openTimes.at(firstIndex) < startTime) firstIndex++;
    return firstIndex > 0 ? this.getBarsFrom(firstIndex) : this;
  }

  public getSortedUniqueBars(): Bars {
    const indicesByOpenTime = new Map<number, number>();
    this.getIndices().forEach((i) => indicesByOpenTime.set(this.openTimes.at(i), i));
    const sortedEntries: [number, number][] = [...indicesByOpenTime].sort(([a], [b]) => a - b);
    return this.select(sortedEntries.map(([_openTime, i]) => i));
  }

  public select(indices: number[]): Bars {
    const selectedBars = new Bars(this, this.timeframe, indices.length);
    selectedBars.copyBars(this, indices, selectedBars.getIndices());
    return selectedBars;
  }

  public merge(changedBars: Bars): Bars {
    const mergedBars: Bars = this.getBarsFrom(0);
    mergedBars.update(changedBars);
    return mergedBars;
  }

  public update(changedBars: Bars): void {
    const changedIndices: number[] = changedBars.getIndices();
    let totalLength: number = this.totalLength;
    const targetIndices: number[] = changedIndices.map((i) => this.findIndex(changedBars.openTimes.at(i)) ?? totalLength++);
    this.totalLength = totalLength;
    this.index = totalLength - 1;
    this.copyBars(changedBars, changedIndices, targetIndices);
    for (const index of targetIndices) this.reportChange(index);
  }

  public getChangedIndices(previousBars: Bars): number[] {
    const changedIndices: number[][] = [
      ...this.numberColumns.map((column) => column.getChangedIndices(previousBars.getOrAddNumberColumn(column.name, column.period))),
      ...this.objectColumns.map((column, i) => column.getChangedIndices(previousBars.objectColumns[i])),
    ];

    return [...new Set(changedIndices.flat())].sort((a, b) => a - b);
  }

  private findIndex(openTime: number): number | undefined {
    let lowIndex: number = 0;
    let highIndex: number = this.totalLength - 1;

    while (lowIndex <= highIndex) {
      const middleIndex: number = Math.floor((lowIndex + highIndex) / 2);
      const middleOpenTime: number = this.openTimes.at(middleIndex);
      if (middleOpenTime === openTime) return middleIndex;

      if (middleOpenTime < openTime) {
        lowIndex = middleIndex + 1;
      } else {
        highIndex = middleIndex - 1;
      }
    }

    return undefined;
  }

  private getBarsFrom(firstIndex: number): Bars {
    const bars = new Bars(this, this.timeframe, this.lengthAtIndex - firstIndex);

    this.numberColumns.forEach((column) => {
      if (!column.isEmpty) bars.getOrAddNumberColumn(column.name, column.period).setValues(column.getValues().slice(firstIndex));
    });

    this.objectColumns.forEach((column, columnIndex) => {
      const laterEntries: [number, unknown][] = column.getEntries().filter(([i]) => i >= firstIndex);
      laterEntries.forEach(([i, object]) => bars.objectColumns[columnIndex].set(i - firstIndex, object));
    });

    return bars;
  }

  private copyBars(sourceBars: Bars, sourceIndices: number[], targetIndices: number[]): void {
    sourceBars.numberColumns.forEach((column) => {
      if (!column.isEmpty) this.getOrAddNumberColumn(column.name, column.period).copyFrom(column, sourceIndices, targetIndices);
    });

    sourceBars.objectColumns.forEach((column, i) => this.objectColumns[i].copyFrom(column, sourceIndices, targetIndices));
  }
}
