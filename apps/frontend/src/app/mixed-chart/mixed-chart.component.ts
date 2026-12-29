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
import { BacktestSignal, Bars, NumberColumn } from '@shared';
import {
  AutoscaleInfo,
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
  LineSeries,
  MouseEventParams,
  TickMarkType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { ChartConfig, ChartCrosshairPrice, ChartLegendValue, ChartPoint, ChartPriceScaleWidths, ChartSignalMarker } from '@interfaces';
import { getBarProfit, isRoundedToZero } from '@utils';
import { isMultiConfig } from '../chart-config/chart-config';
import { BarWindow } from './bar-window';
import { calculateBacktestStats } from './backtest-stats';
import { formatBarTime, formatTickMark, getBarTime } from './chart-time';
import { createPriceFormat, formatPrice, getPriceDecimals } from './price-format';
import { WatermarkPrimitive } from './primitives/watermark-primitive';
import { IndicatorSeriesService } from './services/indicator-series.service';
import { MarkersChartingService } from './services/markers-charting.service';
import { ViewportService } from './services/viewport.service';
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

  protected readonly isRoundedToZero = isRoundedToZero;

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private chart: IChartApi;
  private priceDecimals: number;
  private candlestickSeries: ISeriesApi<'Candlestick'>;
  private profitSeries: ISeriesApi<'Line'>;
  private activePositionSizeSeries: ISeriesApi<'Baseline'>;
  private indicatorSeries: IndicatorSeriesService;
  private markersCharting: MarkersChartingService;
  private viewport: ViewportService;
  private drawnBarWindow: BarWindow | undefined;
  private lastVisibleRangeSize: number | undefined;

  public ngOnChanges(changes: SimpleChanges): void {
    if (!this.chart) return;
    if (changes['bars']) this.drawChangedBars();
    if (changes['includeTradingCosts']) this.drawProfitSeries();
    if (changes['showPositionSize']) this.drawActivePositionSize();
    if (changes['showCharting']) this.markersCharting.drawAll(this.bars(), this.showCharting());
    if (changes['showIndicators']) this.drawIndicators();
  }

  public ngAfterViewInit(): void {
    this.createChart();
  }

  public ngOnDestroy(): void {
    this.viewport.destroy();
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
    this.viewport = new ViewportService(this.chart, this.container().nativeElement, () => this.drawBarWindow());
    this.indicatorSeries = new IndicatorSeriesService(this.chart, this.viewport, this.priceDecimals);
    this.indicatorSeries.createMissingSeries(this.bars());
    this.profitSeries = this.createProfitSeries();
    this.activePositionSizeSeries = this.createActivePositionSizeSeries();
    this.candlestickSeries = this.createCandlestickSeries();
    this.markersCharting = new MarkersChartingService(this.viewport, this.candlestickSeries, this.isMulti());
    this.candlestickSeries.attachPrimitive(new WatermarkPrimitive(this.bars().symbol, this.bars().exchange, this.isMulti()));
    this.markersCharting.setBars(this.bars(), this.showCharting());
    this.viewport.showAllBars(this.bars().lengthAtIndex);
    this.chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => this.handleCrosshairMove(param));
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(() => this.redrawMarkersOnZoom());
    this.chart.timeScale().subscribeSizeChange(() => this.updatePriceScaleWidths());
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
      handleScale: { axisPressedMouseMove: { time: false, price: true }, axisDoubleClickReset: { time: false, price: true } },
      timeScale: {
        timeVisible: true,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatTickMark(time as UTCTimestamp, tickMarkType, this.config().timeframe, this.viewport.barWindow.barsPerPoint),
      },
    };
  }

  private createProfitSeries(): ISeriesApi<'Line'> {
    return this.chart.addSeries(LineSeries, {
      priceScaleId: 'left',
      priceFormat: createPriceFormat(2),
      autoscaleInfoProvider: (getPointsAutoscaleInfo: () => AutoscaleInfo | null) =>
        this.viewport.getAutoscaleInfo(this.getProfits(), getPointsAutoscaleInfo),
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
  }

  private createActivePositionSizeSeries(): ISeriesApi<'Baseline'> {
    return this.chart.addSeries(BaselineSeries, {
      priceScaleId: 'positionSize',
      autoscaleInfoProvider: (getPointsAutoscaleInfo: () => AutoscaleInfo | null) =>
        this.viewport.getAutoscaleInfo(this.bars().activePositionSizes, getPointsAutoscaleInfo),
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

  private drawBarWindow(): void {
    const hasOtherPoints: boolean =
      this.drawnBarWindow?.firstBarIndex !== this.viewport.barWindow.firstBarIndex ||
      this.drawnBarWindow.barsPerPoint !== this.viewport.barWindow.barsPerPoint;

    if (hasOtherPoints) this.clearSeries();
    this.candlestickSeries.setData(this.viewport.barWindow.getCandlesticks(this.bars()));
    this.drawProfitSeries();
    this.drawActivePositionSize();
    this.drawIndicators();
    this.markersCharting.drawMarkers();
    this.drawnBarWindow = this.viewport.barWindow;
  }

  private clearSeries(): void {
    this.candlestickSeries.setData([]);
    this.profitSeries.setData([]);
    this.activePositionSizeSeries.setData([]);
    this.indicatorSeries.clear();
  }

  private drawChangedBars(): void {
    this.markersCharting.setBars(this.bars(), this.showCharting());
    this.viewport.setBarCount(this.bars().lengthAtIndex);
  }

  private drawProfitSeries(): void {
    const points: ChartPoint[] = this.viewport.barWindow.getLinePoints(this.bars(), this.getProfits());
    this.profitSeries.setData(points.map((point: ChartPoint) => ({ ...point, color: this.getProfitLineColor(point.value) })));
  }

  private drawActivePositionSize(): void {
    this.activePositionSizeSeries.setData(
      this.showPositionSize() ? this.viewport.barWindow.getLinePoints(this.bars(), this.bars().activePositionSizes) : [],
    );
  }

  private drawIndicators(): void {
    this.indicatorSeries.setVisible(this.showIndicators());
    this.indicatorSeries.draw(this.bars());
    if (!this.showIndicators()) this.currentIndicatorValues.set([]);
  }

  private getProfits(): NumberColumn {
    return this.includeTradingCosts() ? this.bars().profitsWithCosts : this.bars().profitsWithoutCosts;
  }

  private getProfitLineColor(profit: number): string {
    if (profit > 0) return 'rgba(0,255,0,0.3)';
    if (profit < 0) return 'rgba(255,77,77,0.3)';
    return 'rgba(255,255,255,0.3)';
  }

  private updatePriceScaleWidths(): void {
    this.priceScaleWidths.set({ left: this.chart.priceScale('left').width(), right: this.chart.priceScale('right').width() });
  }

  private redrawMarkersOnZoom(): void {
    const visibleRange: IRange<number> | undefined = this.viewport.getVisibleBarRange();
    if (!visibleRange) return;
    const visibleRangeSize: number = visibleRange.to - visibleRange.from;

    const hasZoomChanged: boolean =
      this.lastVisibleRangeSize === undefined || Math.abs(visibleRangeSize - this.lastVisibleRangeSize) / this.lastVisibleRangeSize >= 0.1;

    if (hasZoomChanged) {
      this.lastVisibleRangeSize = visibleRangeSize;
      this.markersCharting.drawMarkers();
    }
  }

  private handleCrosshairMove(param: MouseEventParams<Time>): void {
    const hoveredIndex: number | undefined = param.point ? this.viewport.getBarIndexAt(param.point.x) : undefined;
    const isOnBar = hoveredIndex !== undefined && hoveredIndex >= 0 && hoveredIndex < this.bars().lengthAtIndex;
    const hoveredBarSignals: readonly BacktestSignal[] = isOnBar ? this.bars().getSignals(hoveredIndex) : [];
    const hoveredMarker: ChartSignalMarker | undefined = this.markersCharting.getSignalMarkerAt(param.point);
    this.hoveredSignalSize.set(hoveredMarker?.size);
    this.indicatorSeries.setHoveredSeries(hoveredMarker ? undefined : param.hoveredSeries);
    if (isOnBar) this.updateLegend(hoveredIndex);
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

  private updateLegend(barIndex: number): void {
    const { open, high, low, close } = this.bars().getPrices(barIndex);

    this.currentOhlc.set({
      time: getBarTime(this.bars(), barIndex),
      open: this.roundToPriceDecimals(open),
      high: this.roundToPriceDecimals(high),
      low: this.roundToPriceDecimals(low),
      close: this.roundToPriceDecimals(close),
    });

    this.currentIndex.set(barIndex);
    this.currentProfit.set(this.roundToTwoDecimals(getBarProfit(this.bars(), barIndex, this.includeTradingCosts())));
    const positionSize: number | undefined = this.showPositionSize() ? this.bars().activePositionSizes.at(barIndex) : undefined;
    this.activePositionSize.set(positionSize === undefined ? undefined : this.roundToTwoDecimals(positionSize));
    this.currentIndicatorValues.set(this.showIndicators() ? this.indicatorSeries.getLegendValues(this.bars(), barIndex) : []);
  }

  private roundToPriceDecimals(price: number): number {
    return Number(price.toFixed(this.priceDecimals));
  }

  private roundToTwoDecimals(value: number): number {
    return Number(value.toFixed(2));
  }
}
