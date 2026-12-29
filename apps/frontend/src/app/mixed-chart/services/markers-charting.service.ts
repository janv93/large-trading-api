import {
  BacktestSignal,
  Bars,
  isExitSignal,
  LinearFunction,
  NumberColumn,
  PivotPointSide,
  Signal,
  SignalReference,
  TrendLine,
  TrendLinePosition,
} from '@shared';
import {
  createSeriesMarkers,
  IRange,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  MouseEventParams,
  Point,
  SeriesMarker,
  SeriesMarkerBarPosition,
  Time,
} from 'lightweight-charts';
import { ChartCompactCircleMarker, ChartSeriesMarker, ChartSignalMarker, ChartSignalPriceLine, ChartTrendLineSegment } from '@interfaces';
import { isRoundedToZero } from '@utils';
import { BarWindow } from '../bar-window';
import { CompactCirclePrimitive } from '../primitives/compact-circle-primitive';
import { SignalMarkersPrimitive } from '../primitives/signal-markers-primitive';
import { SignalPriceLinesPrimitive } from '../primitives/signal-price-lines-primitive';
import { TrendLinesPrimitive } from '../primitives/trend-lines-primitive';
import { getVisibleItems } from '../visible-items';
import { ViewportService } from './viewport.service';

const COMPACT_SIZE_FORMAT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

export class MarkersChartingService {
  private readonly seriesMarkersPlugin: ISeriesMarkersPluginApi<Time>;
  private readonly trendLinesPrimitive: TrendLinesPrimitive;
  private readonly compactCirclePrimitive: CompactCirclePrimitive;
  private readonly signalPriceLinesPrimitive: SignalPriceLinesPrimitive;
  private readonly signalMarkersPrimitive: SignalMarkersPrimitive;
  private bars: Bars;
  private signalMarkers: ChartSignalMarker[] | undefined;
  private signalPriceLines: ChartSignalPriceLine[] = [];
  private compactPivotPointMarkers: ChartCompactCircleMarker[] = [];
  private compactSignalMarkers: ChartCompactCircleMarker[] = [];
  private compactMarkers: ChartCompactCircleMarker[] = [];

  constructor(
    private readonly viewport: ViewportService,
    candlestickSeries: ISeriesApi<'Candlestick'>,
    private readonly isMulti: boolean,
  ) {
    this.trendLinesPrimitive = new TrendLinesPrimitive(viewport);
    this.compactCirclePrimitive = new CompactCirclePrimitive(viewport);
    this.signalPriceLinesPrimitive = new SignalPriceLinesPrimitive(viewport);
    this.signalMarkersPrimitive = new SignalMarkersPrimitive(viewport);
    this.seriesMarkersPlugin = createSeriesMarkers(candlestickSeries, []);
    candlestickSeries.attachPrimitive(this.trendLinesPrimitive);
    candlestickSeries.attachPrimitive(this.compactCirclePrimitive);
    candlestickSeries.attachPrimitive(this.signalPriceLinesPrimitive);
    candlestickSeries.attachPrimitive(this.signalMarkersPrimitive);
  }

  public drawAll(bars: Bars, showCharting: boolean): void {
    this.setBars(bars, showCharting);
    this.drawMarkers();
  }

  public setBars(bars: Bars, showCharting: boolean): void {
    this.bars = bars;
    const chartingBars: Bars = showCharting ? bars : new Bars(bars, bars.timeframe);
    this.setPivotPointMarkers(chartingBars);
    this.setCompactSignalMarkers(bars);
    this.signalMarkers = undefined;

    this.compactMarkers = [...this.compactSignalMarkers, ...this.compactPivotPointMarkers].sort(
      (a: ChartCompactCircleMarker, b: ChartCompactCircleMarker) => a.barIndex - b.barIndex,
    );

    this.setTrendLines(chartingBars);
  }

  public drawMarkers(): void {
    const compactMarkersThreshold: number = this.isMulti ? 50 : 200;

    if (this.getVisibleCompactMarkersCount() > compactMarkersThreshold) {
      this.seriesMarkersPlugin.setMarkers([]);
      this.signalMarkersPrimitive.setMarkers([]);
      this.signalPriceLinesPrimitive.setLines([]);
      this.compactCirclePrimitive.setMarkers(this.compactMarkers);
    } else {
      if (!this.signalMarkers) this.createSignalDrawings();
      this.seriesMarkersPlugin.setMarkers(this.getSeriesMarkers());
      this.signalMarkersPrimitive.setMarkers(this.signalMarkers!);
      this.signalPriceLinesPrimitive.setLines(this.signalPriceLines);
      this.compactCirclePrimitive.setMarkers([]);
    }
  }

  public highlightSignals(hoveredBarSignals: readonly BacktestSignal[], hoveredMarker: ChartSignalMarker | undefined): void {
    const highlightedMarkerIds: string[] = hoveredMarker
      ? [hoveredMarker.id, ...hoveredMarker.entrySignalMarkerIds, ...hoveredMarker.exitSignalMarkerIds]
      : hoveredBarSignals.flatMap((backtestSignal: BacktestSignal) => this.getEntrySignalMarkerIds(backtestSignal));

    this.signalMarkersPrimitive.setHighlightedMarkerIds(new Set<string>(highlightedMarkerIds));
    this.signalPriceLinesPrimitive.setHoveredSignalMarkerId(hoveredMarker?.id);
  }

  public highlightTrendLines(param: MouseEventParams<Time>): void {
    if (param.point && param.logical !== undefined && !this.isOnSignalMarker(param.point)) {
      this.trendLinesPrimitive.setHover(param.point.x, param.point.y);
    } else {
      this.trendLinesPrimitive.setHover(null, null);
    }
  }

  public isOnSignalMarker(point: Point | undefined): boolean {
    return this.getSignalMarkerAt(point) !== undefined;
  }

  public getSignalMarkerAt(point: Point | undefined): ChartSignalMarker | undefined {
    return point && this.signalMarkersPrimitive.getMarkerAt(point.x, point.y);
  }

  private getSeriesMarkers(): SeriesMarker<Time>[] {
    const barWindow: BarWindow = this.viewport.barWindow;
    const windowBarRange: IRange<number> = { from: barWindow.firstBarIndex, to: barWindow.endBarIndex - 1 };

    const markers: ChartSeriesMarker[] = [
      ...getVisibleItems(this.signalMarkers!, windowBarRange).map((m: ChartSignalMarker) => this.getSignalMarkerPlaceholder(m)),
      ...getVisibleItems(this.compactPivotPointMarkers, windowBarRange).map((m: ChartCompactCircleMarker) => this.getPivotPointMarker(m)),
    ];

    return markers.sort((a: ChartSeriesMarker, b: ChartSeriesMarker) => a.barIndex - b.barIndex).map((m: ChartSeriesMarker) => m.marker);
  }

  private setPivotPointMarkers(bars: Bars): void {
    this.compactPivotPointMarkers = bars.pivotPoints
      .getIndices()
      .map((i: number) => this.getCompactMarker(bars, i, bars.pivotPoints.get(i)!.side === PivotPointSide.Low, 'white'));
  }

  private setCompactSignalMarkers(bars: Bars): void {
    const signalBarIndices: number[] = bars.signals.getIndices().filter((i: number) => bars.getSignals(i).length > 0);
    this.compactSignalMarkers = signalBarIndices.map((i: number) => this.getCompactSignalMarker(bars, i));
  }

  private createSignalDrawings(): void {
    const signalBarIndices: number[] = this.bars.signals.getIndices();
    this.signalMarkers = signalBarIndices.flatMap((i: number) => this.getBarSignalMarkers(this.bars, i));
    this.signalPriceLines = signalBarIndices.flatMap((i: number) => this.getBarSignalPriceLines(this.bars, i));
    this.linkExitSignalMarkersToEntries(this.signalMarkers);
  }

  private linkExitSignalMarkersToEntries(signalMarkers: ChartSignalMarker[]): void {
    const signalMarkersById = new Map<string, ChartSignalMarker>(signalMarkers.map((m: ChartSignalMarker) => [m.id, m]));

    signalMarkers.forEach((exitMarker: ChartSignalMarker) => {
      exitMarker.entrySignalMarkerIds.forEach((entryMarkerId: string) => {
        signalMarkersById.get(entryMarkerId)!.exitSignalMarkerIds.push(exitMarker.id);
      });
    });
  }

  private setTrendLines(bars: Bars): void {
    const segments: ChartTrendLineSegment[] = bars.trendLines
      .getIndices()
      .flatMap((i: number) => bars.trendLines.get(i)!.map((trendLine: TrendLine) => this.getTrendLineSegment(trendLine, i, bars)));

    this.trendLinesPrimitive.setSegments(segments);
  }

  private getTrendLineSegment(trendLine: TrendLine, startIndex: number, bars: Bars): ChartTrendLineSegment {
    const edgePrices: NumberColumn = trendLine.position === TrendLinePosition.Above ? bars.highPrices : bars.lowPrices;
    let endIndex: number;
    let endValue: number;

    if (trendLine.breakThroughIndex) {
      const lineFunction = new LinearFunction(trendLine.function.m, trendLine.function.b);
      endIndex = trendLine.breakThroughIndex;
      endValue = lineFunction.getY(trendLine.breakThroughIndex);
    } else {
      endIndex = trendLine.endIndex;
      endValue = edgePrices.at(trendLine.endIndex);
    }

    return { startIndex, startValue: edgePrices.at(startIndex), endIndex, endValue };
  }

  private getVisibleCompactMarkersCount(): number {
    const visibleRange: IRange<number> | undefined = this.viewport.getVisibleBarRange();
    return (
      getVisibleItems(this.compactSignalMarkers, visibleRange).length + getVisibleItems(this.compactPivotPointMarkers, visibleRange).length
    );
  }

  private getCompactMarker(bars: Bars, i: number, isBelowBar: boolean, color: string): ChartCompactCircleMarker {
    return { barIndex: i, price: this.getBarEdgePrice(bars, i, isBelowBar), isBelowBar, color };
  }

  private getBarEdgePrice(bars: Bars, i: number, isBelowBar: boolean): number {
    return isBelowBar ? bars.lowPrices.at(i) : bars.highPrices.at(i);
  }

  private getCompactSignalMarker(bars: Bars, i: number): ChartCompactCircleMarker {
    const signals: Signal[] = bars.getSignals(i).map((s: BacktestSignal) => s.signal);

    const triggeredExitSignals: Signal[] = [Signal.Liquidation, Signal.TakeProfit, Signal.StopLoss].filter((signal: Signal) =>
      signals.includes(signal),
    );

    const isMixed: boolean = (signals.includes(Signal.Buy) && signals.includes(Signal.Sell)) || triggeredExitSignals.length > 1;
    const entrySignal: Signal | undefined = signals.find((s: Signal) => !isExitSignal(s));
    const representativeSignal: Signal = entrySignal && !isMixed ? entrySignal : Signal.Exit;
    return this.getCompactMarker(bars, i, representativeSignal === Signal.Buy, this.getSignalColor(representativeSignal));
  }

  private getBarSignalMarkers(bars: Bars, barIndex: number): ChartSignalMarker[] {
    const barSignalMarkers: ChartSignalMarker[] = [];

    bars.getSignals(barIndex).forEach((backtestSignal: BacktestSignal, signalIndex: number) => {
      const isBelowBar: boolean = this.isShownBelowBar(backtestSignal, bars);
      const size: number | undefined = isExitSignal(backtestSignal.signal) ? undefined : backtestSignal.size;

      barSignalMarkers.push({
        id: this.getSignalMarkerId(barIndex, signalIndex),
        barIndex,
        barEdgePrice: this.getBarEdgePrice(bars, barIndex, isBelowBar),
        isBelowBar,
        label: this.getSignalLabel(backtestSignal.signal),
        size,
        sizeText: size === undefined ? undefined : this.formatSignalSize(size),
        color: this.getSignalColor(backtestSignal.signal),
        entrySignalMarkerIds: this.getEntrySignalMarkerIds(backtestSignal),
        exitSignalMarkerIds: [],
      });
    });

    return barSignalMarkers;
  }

  private formatSignalSize(size: number): string {
    if (isRoundedToZero(size, 2)) return size.toExponential(1);
    const roundedSize: number = Number(size.toFixed(2));
    return roundedSize >= 1000 ? COMPACT_SIZE_FORMAT.format(roundedSize) : roundedSize.toString();
  }

  private getEntrySignalMarkerIds(backtestSignal: BacktestSignal): string[] {
    return (backtestSignal.entrySignalReferences ?? []).map((reference: SignalReference) =>
      this.getSignalMarkerId(reference.barIndex, reference.signalIndex),
    );
  }

  private getSignalMarkerPlaceholder({ barIndex, isBelowBar }: ChartSignalMarker): ChartSeriesMarker {
    const position: SeriesMarkerBarPosition = isBelowBar ? 'belowBar' : 'aboveBar';
    const time: Time = this.viewport.barWindow.getPointTime(this.bars, barIndex);
    return { barIndex, marker: { time, position, shape: 'circle', color: 'transparent', size: 0, text: ' ' } };
  }

  private getBarSignalPriceLines(bars: Bars, barIndex: number): ChartSignalPriceLine[] {
    const linesByPrice = new Map<number, ChartSignalPriceLine>();

    bars.getSignals(barIndex).forEach((backtestSignal: BacktestSignal, signalIndex: number) => {
      const price: number = backtestSignal.price;
      const color: string = this.getSignalColor(backtestSignal.signal);
      if (!linesByPrice.has(price)) linesByPrice.set(price, { barIndex, price, colors: [], signalMarkerIds: [] });
      const line: ChartSignalPriceLine = linesByPrice.get(price)!;
      if (!line.colors.includes(color)) line.colors.push(color);
      line.signalMarkerIds.push(this.getSignalMarkerId(barIndex, signalIndex));
    });

    return [...linesByPrice.values()];
  }

  private getSignalMarkerId(barIndex: number, signalIndex: number): string {
    return `${barIndex}-${signalIndex}`;
  }

  private isShownBelowBar(backtestSignal: BacktestSignal, bars: Bars): boolean {
    if (backtestSignal.signal === Signal.Buy) return true;

    const exitedEntrySignals: Signal[] = (backtestSignal.entrySignalReferences ?? []).map(
      (reference: SignalReference) => bars.getSignals(reference.barIndex)[reference.signalIndex].signal,
    );

    return exitedEntrySignals.length > 0 && exitedEntrySignals.every((s: Signal) => s === Signal.Sell);
  }

  private getSignalLabel(signal: Signal): string {
    const LABELS: Record<string, string> = {
      [Signal.Buy]: 'B',
      [Signal.Sell]: 'S',
      [Signal.Exit]: 'E',
      [Signal.Liquidation]: 'LI',
      [Signal.TakeProfit]: 'TP',
      [Signal.StopLoss]: 'SL',
    };

    return LABELS[signal];
  }

  private getSignalColor(signal: Signal): string {
    if (isExitSignal(signal)) return 'white';
    return signal === Signal.Buy ? '#22c55e' : '#ffd500';
  }

  private getPivotPointMarker({ barIndex, isBelowBar, color }: ChartCompactCircleMarker): ChartSeriesMarker {
    return {
      barIndex,
      marker: {
        time: this.viewport.barWindow.getPointTime(this.bars, barIndex),
        position: isBelowBar ? 'belowBar' : 'aboveBar',
        color,
        shape: isBelowBar ? 'arrowUp' : 'arrowDown',
        text: this.bars.pivotPoints.get(barIndex)!.marketStructure ?? 'PP',
      },
    };
  }
}
