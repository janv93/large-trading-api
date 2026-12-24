import {
  BacktestSignal,
  Bars,
  isExitSignal,
  LinearFunction,
  NumberColumn,
  PivotPoint,
  PivotPointSide,
  Signal,
  SignalReference,
  TrendLine,
  TrendLinePosition,
} from '@shared';
import {
  createSeriesMarkers,
  IChartApi,
  IRange,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  MouseEventParams,
  Point,
  SeriesMarker,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { ChartCompactCircleMarker, ChartSignalMarker, ChartSignalPriceLine, ChartTrendLineSegment } from '@interfaces';
import { getBarTime } from '../chart-time';
import { CompactCirclePrimitive } from '../primitives/compact-circle-primitive';
import { SignalMarkersPrimitive } from '../primitives/signal-markers-primitive';
import { SignalPriceLinesPrimitive } from '../primitives/signal-price-lines-primitive';
import { TrendLinesPrimitive } from '../primitives/trend-lines-primitive';
import { getVisibleItems } from '../visible-items';

const COMPACT_SIZE_FORMAT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

export class MarkersChartingService {
  private readonly seriesMarkersPlugin: ISeriesMarkersPluginApi<Time>;
  private readonly trendLinesPrimitive = new TrendLinesPrimitive();
  private readonly compactCirclePrimitive = new CompactCirclePrimitive();
  private readonly signalPriceLinesPrimitive = new SignalPriceLinesPrimitive();
  private readonly signalMarkersPrimitive = new SignalMarkersPrimitive();
  private pivotPointMarkers: SeriesMarker<Time>[] = [];
  private signalMarkers: ChartSignalMarker[] = [];
  private signalMarkerPlaceholders: SeriesMarker<Time>[] = [];
  private signalPriceLines: ChartSignalPriceLine[] = [];
  private compactPivotPointMarkers: ChartCompactCircleMarker[] = [];
  private compactSignalMarkers: ChartCompactCircleMarker[] = [];

  constructor(
    private readonly chart: IChartApi,
    candlestickSeries: ISeriesApi<'Candlestick'>,
    private readonly isMulti: boolean,
  ) {
    this.seriesMarkersPlugin = createSeriesMarkers(candlestickSeries, []);
    candlestickSeries.attachPrimitive(this.trendLinesPrimitive);
    candlestickSeries.attachPrimitive(this.compactCirclePrimitive);
    candlestickSeries.attachPrimitive(this.signalPriceLinesPrimitive);
    candlestickSeries.attachPrimitive(this.signalMarkersPrimitive);
  }

  public drawAll(bars: Bars, showCharting: boolean): void {
    const chartingBars: Bars = showCharting ? bars : new Bars(bars, bars.timeframe);
    this.setPivotPointMarkers(chartingBars);
    this.setSignalMarkers(bars);
    this.setSignalPriceLines(bars);
    this.drawMarkers();
    this.setTrendLines(chartingBars);
  }

  public drawMarkers(): void {
    const compactMarkersThreshold: number = this.isMulti ? 50 : 200;

    if (this.getVisibleCompactMarkersCount() > compactMarkersThreshold) {
      const compactMarkers: ChartCompactCircleMarker[] = [...this.compactSignalMarkers, ...this.compactPivotPointMarkers];
      compactMarkers.sort((a: ChartCompactCircleMarker, b: ChartCompactCircleMarker) => a.time - b.time);
      this.seriesMarkersPlugin.setMarkers([]);
      this.signalMarkersPrimitive.setMarkers([]);
      this.signalPriceLinesPrimitive.setLines([]);
      this.compactCirclePrimitive.setMarkers(compactMarkers);
    } else {
      const markers: SeriesMarker<Time>[] = [...this.signalMarkerPlaceholders, ...this.pivotPointMarkers];
      markers.sort((a: SeriesMarker<Time>, b: SeriesMarker<Time>) => (a.time as UTCTimestamp) - (b.time as UTCTimestamp));
      this.seriesMarkersPlugin.setMarkers(markers);
      this.signalMarkersPrimitive.setMarkers(this.signalMarkers);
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

  private setPivotPointMarkers(bars: Bars): void {
    this.pivotPointMarkers = [];
    this.compactPivotPointMarkers = [];

    bars.getIndices().forEach((i: number) => {
      const pivotPoint: PivotPoint | undefined = bars.pivotPoints.get(i);
      if (!pivotPoint) return;

      const marker: SeriesMarker<Time> = this.getPivotPointMarker(pivotPoint, getBarTime(bars, i));
      this.pivotPointMarkers.push(marker);
      this.compactPivotPointMarkers.push(this.getCompactMarker(bars, i, marker.position === 'belowBar', marker.color));
    });
  }

  private setSignalMarkers(bars: Bars): void {
    this.signalMarkers = bars.getIndices().flatMap((i: number) => this.getBarSignalMarkers(bars, i));
    this.linkExitSignalMarkersToEntries();
    this.signalMarkerPlaceholders = this.signalMarkers.map((m: ChartSignalMarker) => this.getSignalMarkerPlaceholder(m));
    const signalBarIndices: number[] = bars.getIndices().filter((i: number) => bars.getSignals(i).length > 0);
    this.compactSignalMarkers = signalBarIndices.map((i: number) => this.getCompactSignalMarker(bars, i));
  }

  private setSignalPriceLines(bars: Bars): void {
    this.signalPriceLines = bars.getIndices().flatMap((i: number) => this.getBarSignalPriceLines(bars, i));
  }

  private linkExitSignalMarkersToEntries(): void {
    const signalMarkersById = new Map<string, ChartSignalMarker>(
      this.signalMarkers.map((m: ChartSignalMarker) => [m.id, m]),
    );

    this.signalMarkers.forEach((exitMarker: ChartSignalMarker) => {
      exitMarker.entrySignalMarkerIds.forEach((entryMarkerId: string) => {
        signalMarkersById.get(entryMarkerId)!.exitSignalMarkerIds.push(exitMarker.id);
      });
    });
  }

  private setTrendLines(bars: Bars): void {
    const segments: ChartTrendLineSegment[] = bars
      .getIndices()
      .flatMap((i: number) => (bars.trendLines.get(i) ?? []).map((trendLine: TrendLine) => this.getTrendLineSegment(trendLine, i, bars)));

    this.trendLinesPrimitive.setSegments(segments);
  }

  private getTrendLineSegment(trendLine: TrendLine, startIndex: number, bars: Bars): ChartTrendLineSegment {
    const edgePrices: NumberColumn = trendLine.position === TrendLinePosition.Above ? bars.highPrices : bars.lowPrices;
    let endTime: number;
    let endValue: number;

    if (trendLine.breakThroughIndex) {
      const lineFunction = new LinearFunction(trendLine.function.m, trendLine.function.b);
      endTime = getBarTime(bars, trendLine.breakThroughIndex);
      endValue = lineFunction.getY(trendLine.breakThroughIndex);
    } else {
      endTime = getBarTime(bars, trendLine.endIndex);
      endValue = edgePrices.at(trendLine.endIndex);
    }

    return { startTime: getBarTime(bars, startIndex), startValue: edgePrices.at(startIndex), endTime, endValue };
  }

  private getVisibleCompactMarkersCount(): number {
    const visibleRange: IRange<Time> | null = this.chart.timeScale().getVisibleRange();
    return (
      getVisibleItems(this.compactSignalMarkers, visibleRange).length + getVisibleItems(this.compactPivotPointMarkers, visibleRange).length
    );
  }

  private getCompactMarker(bars: Bars, i: number, isBelowBar: boolean, color: string): ChartCompactCircleMarker {
    return { time: getBarTime(bars, i), price: this.getBarEdgePrice(bars, i, isBelowBar), isBelowBar, color };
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
        time: getBarTime(bars, barIndex),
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
    const roundedSize: number = Number(size.toFixed(2));
    if (roundedSize === 0 && size > 0) return size.toExponential(1);
    return roundedSize >= 1000 ? COMPACT_SIZE_FORMAT.format(roundedSize) : roundedSize.toString();
  }

  private getEntrySignalMarkerIds(backtestSignal: BacktestSignal): string[] {
    return (backtestSignal.entrySignalReferences ?? []).map((reference: SignalReference) =>
      this.getSignalMarkerId(reference.barIndex, reference.signalIndex),
    );
  }

  private getSignalMarkerPlaceholder(marker: ChartSignalMarker): SeriesMarker<Time> {
    return {
      time: marker.time as UTCTimestamp,
      position: marker.isBelowBar ? 'belowBar' : 'aboveBar',
      shape: 'circle',
      color: 'transparent',
      size: 0,
      text: ' ',
    };
  }

  private getBarSignalPriceLines(bars: Bars, barIndex: number): ChartSignalPriceLine[] {
    const linesByPrice = new Map<number, ChartSignalPriceLine>();

    bars.getSignals(barIndex).forEach((backtestSignal: BacktestSignal, signalIndex: number) => {
      const price: number = backtestSignal.price;
      const color: string = this.getSignalColor(backtestSignal.signal);
      if (!linesByPrice.has(price)) linesByPrice.set(price, { time: getBarTime(bars, barIndex), price, colors: [], signalMarkerIds: [] });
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

  private getPivotPointMarker(pivotPoint: PivotPoint, time: UTCTimestamp): SeriesMarker<Time> {
    const isHigh: boolean = pivotPoint.side === PivotPointSide.High;

    return {
      time,
      position: isHigh ? 'aboveBar' : 'belowBar',
      color: 'white',
      shape: isHigh ? 'arrowDown' : 'arrowUp',
      text: pivotPoint.marketStructure ?? 'PP',
    };
  }
}
