import {
  BacktestSignal,
  Bar,
  isCloseSignal,
  LinearFunction,
  PivotPoint,
  PivotPointSide,
  Signal,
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
  SeriesMarker,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { ChartCompactCircleMarker, ChartTrendLineSegment } from '@interfaces';
import { getBarTime } from '../chart-time';
import { CompactCirclePrimitive } from '../primitives/compact-circle-primitive';
import { TrendLinesPrimitive } from '../primitives/trend-lines-primitive';

export class MarkersChartingService {
  private readonly seriesMarkersPlugin: ISeriesMarkersPluginApi<Time>;
  private readonly trendLinesPrimitive = new TrendLinesPrimitive();
  private readonly compactCirclePrimitive = new CompactCirclePrimitive();
  private pivotPointMarkers: SeriesMarker<Time>[] = [];
  private signalMarkers: SeriesMarker<Time>[] = [];
  private compactPivotPointMarkers: ChartCompactCircleMarker[] = [];
  private compactSignalMarkers: ChartCompactCircleMarker[] = [];
  private highlightedOpenTimes = new Set<number>();

  constructor(
    private readonly chart: IChartApi,
    candlestickSeries: ISeriesApi<'Candlestick'>,
    private readonly isMulti: boolean,
  ) {
    this.seriesMarkersPlugin = createSeriesMarkers(candlestickSeries, []);
    candlestickSeries.attachPrimitive(this.trendLinesPrimitive);
    candlestickSeries.attachPrimitive(this.compactCirclePrimitive);
  }

  public drawAll(bars: Bar[], showCharting: boolean): void {
    const chartingBars: Bar[] = showCharting ? bars : [];
    this.setPivotPointMarkers(chartingBars);
    this.setSignalMarkers(bars);
    this.drawMarkers();
    this.setTrendLines(chartingBars);
  }

  public drawMarkers(): void {
    const compactMarkersThreshold: number = this.isMulti ? 50 : 200;

    if (this.getVisibleMarkersCount() > compactMarkersThreshold) {
      const compactMarkers: ChartCompactCircleMarker[] = [...this.compactSignalMarkers, ...this.compactPivotPointMarkers];
      compactMarkers.sort((a: ChartCompactCircleMarker, b: ChartCompactCircleMarker) => a.time - b.time);
      this.seriesMarkersPlugin.setMarkers([]);
      this.compactCirclePrimitive.setMarkers(compactMarkers);
    } else {
      const markers: SeriesMarker<Time>[] = [...this.signalMarkers, ...this.pivotPointMarkers];
      markers.sort((a: SeriesMarker<Time>, b: SeriesMarker<Time>) => (a.time as UTCTimestamp) - (b.time as UTCTimestamp));
      this.seriesMarkersPlugin.setMarkers(markers);
      this.compactCirclePrimitive.setMarkers([]);
    }
  }

  public highlightOpenSignals(bar: Bar, bars: Bar[]): void {
    const openTimes = new Set<number>(
      bar.backtest.signals.flatMap((signal: BacktestSignal) =>
        (signal.openSignalReferences ?? []).map((reference) => bars[reference.barIndex].times.open),
      ),
    );

    const hasChanged: boolean =
      openTimes.size !== this.highlightedOpenTimes.size || [...openTimes].some((time: number) => !this.highlightedOpenTimes.has(time));

    if (hasChanged) this.setHighlightedOpenTimes(openTimes);
  }

  public highlightTrendLines(param: MouseEventParams<Time>): void {
    if (param.point && param.logical !== undefined) {
      this.trendLinesPrimitive.setHover(param.point.x, param.point.y);
    } else {
      this.trendLinesPrimitive.setHover(null, null);
    }
  }

  private setHighlightedOpenTimes(openTimes: Set<number>): void {
    this.highlightedOpenTimes = openTimes;

    this.signalMarkers.forEach((marker: SeriesMarker<Time>) => {
      marker.size = openTimes.has((marker.time as UTCTimestamp) * 1000) ? 3 : undefined;
    });

    this.drawMarkers();
  }

  private setPivotPointMarkers(bars: Bar[]): void {
    this.pivotPointMarkers = [];
    this.compactPivotPointMarkers = [];

    bars.forEach((bar: Bar) => {
      if (!bar.chart?.pivotPoint) return;
      const marker: SeriesMarker<Time> = this.getPivotPointMarker(bar.chart.pivotPoint, bar);
      this.pivotPointMarkers.push(marker);
      this.compactPivotPointMarkers.push(this.getCompactMarker(marker, bar));
    });
  }

  private setSignalMarkers(bars: Bar[]): void {
    this.signalMarkers = [];
    this.compactSignalMarkers = [];

    bars.forEach((bar: Bar) => {
      if (!bar.backtest.signals.length) return;
      const marker: SeriesMarker<Time> = this.getSignalMarker(bar);
      if (this.highlightedOpenTimes.has(bar.times.open)) marker.size = 3;
      this.signalMarkers.push(marker);
      this.compactSignalMarkers.push(this.getCompactMarker(marker, bar));
    });
  }

  private setTrendLines(bars: Bar[]): void {
    const segments: ChartTrendLineSegment[] = bars.flatMap((bar: Bar) =>
      (bar.chart?.trendLines ?? []).map((trendLine: TrendLine) => this.getTrendLineSegment(trendLine, bar, bars)),
    );

    this.trendLinesPrimitive.setSegments(segments);
  }

  private getTrendLineSegment(trendLine: TrendLine, startBar: Bar, bars: Bar[]): ChartTrendLineSegment {
    const isAbove: boolean = trendLine.position === TrendLinePosition.Above;
    const startValue: number = isAbove ? startBar.prices.high : startBar.prices.low;
    let endTime: number;
    let endValue: number;

    if (trendLine.breakThroughIndex) {
      const lineFunction = new LinearFunction(trendLine.function.m, trendLine.function.b);
      endTime = getBarTime(bars[trendLine.breakThroughIndex]);
      endValue = lineFunction.getY(trendLine.breakThroughIndex);
    } else {
      const endBar: Bar = bars[trendLine.endIndex];
      endTime = getBarTime(endBar);
      endValue = isAbove ? endBar.prices.high : endBar.prices.low;
    }

    return { startTime: getBarTime(startBar), startValue, endTime, endValue };
  }

  private getVisibleMarkersCount(): number {
    const visibleRange: IRange<Time> = this.chart.timeScale().getVisibleRange()!;
    const visibleFrom = visibleRange.from as UTCTimestamp;
    const visibleTo = visibleRange.to as UTCTimestamp;

    const isVisible = (marker: SeriesMarker<Time>): boolean => {
      const markerTime = marker.time as UTCTimestamp;
      return markerTime >= visibleFrom && markerTime <= visibleTo;
    };

    return this.signalMarkers.filter(isVisible).length + this.pivotPointMarkers.filter(isVisible).length;
  }

  private getCompactMarker(marker: SeriesMarker<Time>, bar: Bar): ChartCompactCircleMarker {
    const isBelowBar: boolean = marker.position === 'belowBar';
    return { time: getBarTime(bar), price: isBelowBar ? bar.prices.low : bar.prices.high, isBelowBar, color: marker.color };
  }

  private getSignalMarker(bar: Bar): SeriesMarker<Time> {
    const backtestSignals: BacktestSignal[] = bar.backtest.signals;
    const label: string = this.getSignalLabel(backtestSignals.map((backtestSignal: BacktestSignal) => backtestSignal.signal));
    const isBuyLabel: boolean = ['BUY', 'CBUY'].includes(label);
    const isSellLabel: boolean = ['SELL', 'CSELL'].includes(label);

    const totalSize: number = backtestSignals.reduce(
      (sum: number, backtestSignal: BacktestSignal) => (isCloseSignal(backtestSignal.signal) ? sum : sum + backtestSignal.size!),
      0,
    );

    return {
      time: getBarTime(bar),
      position: isBuyLabel ? 'belowBar' : 'aboveBar',
      color: isBuyLabel ? 'lime' : isSellLabel ? '#ffd500' : 'white',
      shape: isBuyLabel ? 'arrowUp' : 'arrowDown',
      text: label + (totalSize ? ` ${totalSize.toFixed(2)}` : ''),
    };
  }

  private getSignalLabel(signals: Signal[]): string {
    const hasBuy: boolean = signals.includes(Signal.Buy);
    const hasSell: boolean = signals.includes(Signal.Sell);
    const hasClose: boolean = signals.includes(Signal.Close);
    const triggeredCloseLabels: string[] = [];
    if (signals.includes(Signal.Liquidation)) triggeredCloseLabels.push('LIQ');
    if (signals.includes(Signal.TakeProfit)) triggeredCloseLabels.push('TP');
    if (signals.includes(Signal.StopLoss)) triggeredCloseLabels.push('SL');
    const hasTriggeredClose: boolean = triggeredCloseLabels.length > 0;
    const hasMultipleTriggeredCloses: boolean = triggeredCloseLabels.length > 1;

    if (hasBuy && hasSell) return 'MIX';

    if (hasBuy || hasSell) {
      if (!hasClose && !hasTriggeredClose) return hasBuy ? 'BUY' : 'SELL';
      if (hasMultipleTriggeredCloses) return 'MIX';
      return hasBuy ? 'CBUY' : 'CSELL';
    }

    if (!hasTriggeredClose) return 'CLOSE';
    if (hasClose || hasMultipleTriggeredCloses) return 'MIX';
    return triggeredCloseLabels[0];
  }

  private getPivotPointMarker(pivotPoint: PivotPoint, bar: Bar): SeriesMarker<Time> {
    const isHigh: boolean = pivotPoint.side === PivotPointSide.High;

    return {
      time: getBarTime(bar),
      position: isHigh ? 'aboveBar' : 'belowBar',
      color: 'white',
      shape: isHigh ? 'arrowDown' : 'arrowUp',
      text: pivotPoint.marketStructure ?? 'PP',
    };
  }
}
