import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  input,
  OnChanges,
  OnDestroy,
  signal,
  SimpleChanges,
  viewChild,
} from '@angular/core';
import { BacktestSignal, Bars } from '@shared';
import {
  BaselineData,
  BaselineSeries,
  CandlestickData,
  CandlestickSeries,
  ChartOptions,
  createChart,
  CrosshairMode,
  DeepPartial,
  IChartApi,
  IRange,
  ISeriesApi,
  LineData,
  LineSeries,
  MouseEventParams,
  TickMarkType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { ChartConfig, ChartCrosshairPrice, ChartLegendValue, ChartPriceScaleWidths, ChartSignalMarker } from '@interfaces';
import { getBarProfit } from '@utils';
import { isMultiConfig } from '../chart-config/chart-config';
import { calculateBacktestStats } from './backtest-stats';
import { formatBarTime, formatTickMark, getBarTime } from './chart-time';
import { drawChangedPoints } from './draw-changed-points';
import { createPriceFormat, formatPrice, getPriceDecimals } from './price-format';
import { WatermarkPrimitive } from './primitives/watermark-primitive';
import { IndicatorSeriesService } from './services/indicator-series.service';
import { MarkersChartingService } from './services/markers-charting.service';
import { createStatsCharts } from './stats-charts';

@Component({
  selector: 'mixed-chart',
  templateUrl: './mixed-chart.component.html',
  styleUrls: ['./mixed-chart.component.scss'],
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MixedChartComponent implements OnChanges, AfterViewInit, OnDestroy {
  public readonly bars = input.required<Bars>();
  public readonly config = input.required<ChartConfig>();
  public readonly includeTradingCosts = input.required<boolean>();
  public readonly showPositionSize = input.required<boolean>();
  public readonly showCharting = input.required<boolean>();
  public readonly showIndicators = input.required<boolean>();
  public readonly isMulti = computed(() => isMultiConfig(this.config()));
  public readonly stats = computed(() => calculateBacktestStats(this.bars(), this.includeTradingCosts()));
  public readonly statsCharts = computed(() => createStatsCharts(this.stats()));
  public readonly isChartHovered = signal(false);
  public readonly currentOhlc = signal<CandlestickData | undefined>(undefined);
  public readonly currentProfit = signal(0);
  public readonly currentIndex = signal<number | undefined>(undefined);
  public readonly activePositionSize = signal<number | undefined>(undefined);
  public readonly hoveredSignalSize = signal<number | undefined>(undefined);
  public readonly currentIndicatorValues = signal<ChartLegendValue[]>([]);
  public readonly crosshairPrice = signal<ChartCrosshairPrice | undefined>(undefined);
  public readonly priceScaleWidths = signal<ChartPriceScaleWidths>({ left: 0, right: 0 });

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private chart: IChartApi;
  private priceDecimals: number;
  private candlestickSeries: ISeriesApi<'Candlestick'>;
  private profitSeries: ISeriesApi<'Line'>;
  private activePositionSizeSeries: ISeriesApi<'Baseline'>;
  private indicatorSeries: IndicatorSeriesService;
  private markersCharting: MarkersChartingService;
  private drawnBars: Bars;
  private lastVisibleRangeSize: number | undefined;

  public ngOnChanges(changes: SimpleChanges): void {
    if (!this.chart) return;
    if (changes['bars']) this.drawChangedBars();
    if (changes['includeTradingCosts']) this.drawProfitSeries();
    if (changes['showPositionSize']) this.drawActivePositionSize();
    if (changes['showCharting']) this.markersCharting.drawAll(this.bars(), this.showCharting());
    if (changes['showIndicators']) this.applyIndicatorVisibility();
  }

  public ngAfterViewInit(): void {
    this.createChart();
  }

  public ngOnDestroy(): void {
    this.chart.remove();
  }

  public getProfitColorClass(profit: number): string {
    if (profit > 0) return 'green';
    if (profit < 0) return 'red';
    return 'grey';
  }

  public getDrawdownColorClass(maxDrawdown: number, profit: number): string {
    if (maxDrawdown === 0 && profit === 0) return 'grey';
    return maxDrawdown < profit ? 'green' : 'red';
  }

  private createChart(): void {
    this.chart = createChart(this.container().nativeElement, this.getChartOptions());
    this.priceDecimals = getPriceDecimals(this.bars());
    this.indicatorSeries = new IndicatorSeriesService(this.chart, this.priceDecimals);
    this.indicatorSeries.draw(this.bars());
    this.profitSeries = this.createProfitSeries();
    this.activePositionSizeSeries = this.createActivePositionSizeSeries();
    this.candlestickSeries = this.createCandlestickSeries();
    this.markersCharting = new MarkersChartingService(this.chart, this.candlestickSeries, this.isMulti());
    this.candlestickSeries.attachPrimitive(new WatermarkPrimitive(this.bars().symbol, this.bars().exchange, this.isMulti()));
    this.drawSeries();
    this.chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => this.handleCrosshairMove(param));
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(() => this.redrawMarkersOnZoom());
    this.chart.timeScale().subscribeSizeChange(() => this.updatePriceScaleWidths());
    this.chart.timeScale().fitContent();
  }

  private getChartOptions(): DeepPartial<ChartOptions> {
    return {
      autoSize: true,
      layout: { background: { color: '#1a1a1a' }, textColor: '#FFFFFF' },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#FFFFFF', labelBackgroundColor: '#303030' },
        horzLine: { color: '#FFFFFF', labelBackgroundColor: '#303030' },
      },
      localization: {
        timeFormatter: (time: UTCTimestamp) => formatBarTime(time, this.config().timeframe),
      },
      leftPriceScale: { visible: !this.isMulti() },
      rightPriceScale: { visible: !this.isMulti() },
      timeScale: {
        minBarSpacing: 0.001,
        timeVisible: true,
        enableConflation: true,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatTickMark(time as UTCTimestamp, tickMarkType, this.config().timeframe),
      },
    };
  }

  private createProfitSeries(): ISeriesApi<'Line'> {
    return this.chart.addSeries(LineSeries, {
      priceScaleId: 'left',
      priceFormat: createPriceFormat(2),
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
  }

  private createActivePositionSizeSeries(): ISeriesApi<'Baseline'> {
    return this.chart.addSeries(BaselineSeries, {
      priceScaleId: 'positionSize',
      baseValue: { type: 'price', price: 0 },
      lineWidth: 1,
      topLineColor: 'rgba(0, 255, 162, 0.4)',
      topFillColor1: 'rgba(0, 255, 162, 0.15)',
      topFillColor2: 'rgba(0, 255, 162, 0.15)',
      bottomLineColor: 'rgba(255, 0, 170, 0.4)',
      bottomFillColor1: 'rgba(255, 0, 170, 0.15)',
      bottomFillColor2: 'rgba(255, 0, 170, 0.15)',
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
  }

  private createCandlestickSeries(): ISeriesApi<'Candlestick'> {
    return this.chart.addSeries(CandlestickSeries, {
      priceScaleId: 'right',
      priceFormat: createPriceFormat(this.priceDecimals),
      priceLineVisible: false,
      lastValueVisible: false,
    });
  }

  private drawSeries(): void {
    this.drawProfitSeries();
    this.drawActivePositionSize();
    this.candlestickSeries.setData(this.getAllPoints((bars: Bars, i: number) => this.getCandlestickData(bars, i)));
    this.markersCharting.drawAll(this.bars(), this.showCharting());
    this.applyIndicatorVisibility();
    this.drawnBars = this.bars();
  }

  private drawChangedBars(): void {
    const changedIndices: number[] = this.bars().getChangedIndices(this.drawnBars);

    drawChangedPoints(this.candlestickSeries, this.drawnBars, this.bars(), changedIndices, (bars: Bars, i: number) =>
      this.getCandlestickData(bars, i),
    );

    drawChangedPoints(this.profitSeries, this.drawnBars, this.bars(), changedIndices, (bars: Bars, i: number) =>
      this.getProfitData(bars, i),
    );

    if (this.showPositionSize()) {
      drawChangedPoints(this.activePositionSizeSeries, this.drawnBars, this.bars(), changedIndices, (bars: Bars, i: number) =>
        this.getPositionSizeData(bars, i),
      );
    }

    this.indicatorSeries.drawChangedBars(this.drawnBars, this.bars(), changedIndices);
    this.markersCharting.drawAll(this.bars(), this.showCharting());
    this.drawnBars = this.bars();
  }

  private drawProfitSeries(): void {
    this.profitSeries.setData(this.getAllPoints((bars: Bars, i: number) => this.getProfitData(bars, i)));
  }

  private drawActivePositionSize(): void {
    const points: BaselineData[] = this.showPositionSize()
      ? this.getAllPoints((bars: Bars, i: number) => this.getPositionSizeData(bars, i))
      : [];

    this.activePositionSizeSeries.setData(points);
  }

  private applyIndicatorVisibility(): void {
    this.indicatorSeries.setVisible(this.showIndicators());
    if (!this.showIndicators()) this.currentIndicatorValues.set([]);
  }

  private getAllPoints<Point>(getPoint: (bars: Bars, i: number) => Point): Point[] {
    return this.bars()
      .getIndices()
      .map((i: number) => getPoint(this.bars(), i));
  }

  private getCandlestickData(bars: Bars, i: number): CandlestickData {
    return { time: getBarTime(bars, i), ...bars.getPrices(i) };
  }

  private getProfitData(bars: Bars, i: number): LineData {
    const profit: number = getBarProfit(bars, i, this.includeTradingCosts());
    return { time: getBarTime(bars, i), value: profit, color: this.getProfitLineColor(profit) };
  }

  private getProfitLineColor(profit: number): string {
    if (profit > 0) return 'rgba(0,255,0,0.3)';
    if (profit < 0) return 'rgba(255,77,77,0.3)';
    return 'rgba(255,255,255,0.3)';
  }

  private getPositionSizeData(bars: Bars, i: number): BaselineData {
    return { time: getBarTime(bars, i), value: bars.activePositionSizes.at(i) };
  }

  private updatePriceScaleWidths(): void {
    this.priceScaleWidths.set({ left: this.chart.priceScale('left').width(), right: this.chart.priceScale('right').width() });
  }

  private redrawMarkersOnZoom(): void {
    const visibleRange: IRange<Time> | null = this.chart.timeScale().getVisibleRange();
    if (!visibleRange) return;
    const visibleRangeSize: number = (visibleRange.to as UTCTimestamp) - (visibleRange.from as UTCTimestamp);

    const hasZoomChanged: boolean =
      this.lastVisibleRangeSize === undefined || Math.abs(visibleRangeSize - this.lastVisibleRangeSize) / this.lastVisibleRangeSize >= 0.1;

    if (hasZoomChanged) {
      this.lastVisibleRangeSize = visibleRangeSize;
      this.markersCharting.drawMarkers();
    }
  }

  private handleCrosshairMove(param: MouseEventParams<Time>): void {
    const hoveredIndex: number | undefined = param.logical;
    const isOnBar = hoveredIndex !== undefined && hoveredIndex < this.bars().lengthAtIndex;
    const hoveredBarSignals: readonly BacktestSignal[] = isOnBar ? this.bars().getSignals(hoveredIndex) : [];
    const hoveredMarker: ChartSignalMarker | undefined = this.markersCharting.getSignalMarkerAt(param.point);
    this.hoveredSignalSize.set(hoveredMarker?.size);
    this.indicatorSeries.setHoveredSeries(hoveredMarker ? undefined : param.hoveredSeries);
    this.updateLegend(param);
    if (this.isMulti()) this.updateCrosshairPrice(param);
    this.markersCharting.highlightSignals(hoveredBarSignals, hoveredMarker);
    if (this.showCharting()) this.markersCharting.highlightTrendLines(param);
  }

  private updateCrosshairPrice(param: MouseEventParams<Time>): void {
    const price: number | null = param.point ? this.candlestickSeries.coordinateToPrice(param.point.y) : null;
    this.crosshairPrice.set(
      param.point && price !== null ? { text: formatPrice(price, this.priceDecimals), top: param.point.y } : undefined,
    );
  }

  private updateLegend(param: MouseEventParams<Time>): void {
    const ohlc = param.seriesData.get(this.candlestickSeries) as CandlestickData | undefined;
    if (!ohlc) return;
    const profitData = param.seriesData.get(this.profitSeries) as LineData | undefined;
    const positionSizeData = param.seriesData.get(this.activePositionSizeSeries) as BaselineData | undefined;

    this.currentOhlc.set({
      time: ohlc.time,
      open: this.roundToPriceDecimals(ohlc.open),
      high: this.roundToPriceDecimals(ohlc.high),
      low: this.roundToPriceDecimals(ohlc.low),
      close: this.roundToPriceDecimals(ohlc.close),
    });

    this.currentIndex.set(param.logical);
    this.currentProfit.set(profitData ? this.roundToTwoDecimals(profitData.value) : 0);
    this.activePositionSize.set(positionSizeData ? this.roundToTwoDecimals(positionSizeData.value) : undefined);
    this.currentIndicatorValues.set(this.showIndicators() ? this.indicatorSeries.getLegendValues(param) : []);
  }

  private roundToPriceDecimals(price: number): number {
    return Number(price.toFixed(this.priceDecimals));
  }

  private roundToTwoDecimals(value: number): number {
    return Number(value.toFixed(2));
  }
}
