import {
  Component,
  ElementRef,
  Inject,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Renderer2,
  signal,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { Bar, getBarProfit } from '@shared';
import {
  BaselineData,
  BaselineSeries,
  CandlestickData,
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  IChartApi,
  IRange,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  LineData,
  LineSeries,
  MouseEventParams,
  TickMarkType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { isMultiConfig } from '../chart-config/chart-config';
import { ChartBacktestStats, ChartConfig, ChartStatsCharts } from '@interfaces';
import { drawChangedPoints } from './draw-changed-points';
import { CompactCirclePrimitive } from './primitives/compact-circle-primitive';
import { TrendLinesPrimitive } from './primitives/trend-lines-primitive';
import { WatermarkPrimitive } from './primitives/watermark-primitive';
import { IndicatorSeriesService } from './services/indicator-series.service';
import { MarkersChartingService } from './services/markers-charting.service';
import { StatsService } from './services/stats.service';
import { createStatsCharts } from './stats-charts';

@Component({
  selector: 'mixed-chart',
  templateUrl: './mixed-chart.component.html',
  styleUrls: ['./mixed-chart.component.scss'],
  standalone: false,
})
export class MixedChartComponent implements OnInit, OnChanges, OnDestroy {
  @ViewChild('container') containerRef: ElementRef;
  @ViewChild('legend') legend: ElementRef;
  @Input() bars: Bar[];
  @Input() includeTradingCosts: boolean = false;
  @Input() showPositionSize: boolean = false;
  @Input() showCharting: boolean = true;
  @Input() showIndicators: boolean = true;
  @Input() config: ChartConfig;

  public readonly chartHovered = signal(false);
  public readonly currentOhlc = signal<CandlestickData | undefined>(undefined);
  public readonly currentProfit = signal<number>(0);
  public readonly currentIndex = signal<number | undefined>(undefined);
  public readonly openPositionSize = signal<number | undefined>(undefined);
  public readonly currentIndicatorValues = signal<{ label: string; value: string }[]>([]);
  public readonly crosshairPrice = signal<{ text: string; top: number } | undefined>(undefined);
  public readonly priceScaleWidths = signal<{ left: number; right: number }>({ left: 0, right: 0 });
  public stats: ChartBacktestStats;
  public statsCharts: ChartStatsCharts;

  private chart: IChartApi;
  private candlestickSeries: ISeriesApi<'Candlestick'>;
  private profitSeries: ISeriesApi<'Line'> | undefined;
  private openPositionSizeSeries: ISeriesApi<'Baseline'> | undefined;
  private trendLinesPrimitive: TrendLinesPrimitive | undefined;
  private compactCirclePrimitive: CompactCirclePrimitive | undefined;
  private watermarkPrimitive: WatermarkPrimitive | undefined;
  private seriesMarkersPlugin: ISeriesMarkersPluginApi<Time> | undefined;
  private positionSizeChecked: boolean = false;
  private finalProfit: number[] = [];
  private drawnBars: Bar[] = [];
  private crosshairMoveHandler: ((param: MouseEventParams<Time>) => void) | undefined;
  private visibleRangeChangeHandler: (() => void) | undefined;
  private sizeChangeHandler: (() => void) | undefined;
  private lastVisibleRangeSize: number | undefined;
  private resizeUnlisten: (() => void) | undefined;

  private readonly months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  private indicatorSeriesService: IndicatorSeriesService = new IndicatorSeriesService();
  private markersChartingService: MarkersChartingService = new MarkersChartingService();

  constructor(
    private statsService: StatsService,
    @Inject(Renderer2) private renderer: Renderer2,
  ) {}

  public get isMulti(): boolean {
    return isMultiConfig(this.config);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['includeTradingCosts'] && this.chart) {
      this.setFinalProfits();
      this.updateStats();
      this.drawSeries();
      this.applyDisplayOptions();
    } else if (changes['bars'] && this.chart) {
      this.drawChangedBars();
    }

    if (changes['showPositionSize']) this.positionSizeChecked = this.showPositionSize;
    if (this.chart && (changes['showPositionSize'] || changes['showCharting'] || changes['showIndicators'])) this.applyDisplayOptions();
  }

  ngOnInit(): void {
    this.setFinalProfits();
    this.updateStats();
    this.handleResize();
  }

  ngAfterViewInit(): void {
    this.createChart();
  }

  ngOnDestroy(): void {
    this.resizeUnlisten?.();

    if (this.crosshairMoveHandler && this.chart) {
      this.chart.unsubscribeCrosshairMove(this.crosshairMoveHandler);
    }

    if (this.visibleRangeChangeHandler && this.chart) {
      this.chart.timeScale().unsubscribeVisibleLogicalRangeChange(this.visibleRangeChangeHandler);
    }

    if (this.sizeChangeHandler && this.chart) {
      this.chart.timeScale().unsubscribeSizeChange(this.sizeChangeHandler);
    }

    if (this.chart) {
      this.chart.remove();
      this.chart = undefined as any;
    }
  }

  public formatBarTime(time: Time): string {
    return this.formatTimeByTimeframe(time as UTCTimestamp);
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

  private applyDisplayOptions(): void {
    this.positionSizeChecked = this.showPositionSize;
    this.drawOpenPositionSize();
    this.drawMarkersAndCharting();
    this.indicatorSeriesService.setVisible(this.showIndicators);
    if (!this.showIndicators) this.currentIndicatorValues.set([]);
  }

  private createChart(): void {
    const container = this.containerRef.nativeElement;
    const width: number = Math.floor(container.getBoundingClientRect().width);
    const height: number = Math.floor(container.getBoundingClientRect().height);

    this.chart = createChart(container, {
      width,
      height,
      leftPriceScale: { visible: !this.isMulti },
      rightPriceScale: { visible: !this.isMulti },
      timeScale: { minBarSpacing: 0.001, timeVisible: true, enableConflation: true },
    });

    this.applyDarkTheme(this.chart);
    this.drawSeries();
    this.applyDisplayOptions();
    this.subscribeCrosshairMove();
    this.subscribeVisibleRangeChange();
    this.subscribeSizeChange();
    this.chart.timeScale().fitContent();
  }

  private subscribeSizeChange(): void {
    this.sizeChangeHandler = () => {
      this.priceScaleWidths.set({ left: this.chart.priceScale('left').width(), right: this.chart.priceScale('right').width() });
    };

    this.chart.timeScale().subscribeSizeChange(this.sizeChangeHandler);
  }

  private handleResize(): void {
    this.resizeUnlisten = this.renderer.listen('window', 'resize', () => {
      const container = this.containerRef.nativeElement;

      if (this.chart) {
        this.chart.resize(container.clientWidth, container.clientHeight);
      }
    });
  }

  private drawSeries(): void {
    this.indicatorSeriesService.draw(this.chart, this.bars);
    this.drawProfitSeries();
    this.initOpenPositionSizeSeries();
    this.drawCandlestickSeries();
    this.drawnBars = this.bars;
  }

  private drawChangedBars(): void {
    const changedIndices: number[] = this.getChangedBarIndices();
    drawChangedPoints(this.candlestickSeries, this.drawnBars, this.bars, changedIndices, (bar: Bar) => this.getCandlestickData(bar));
    drawChangedPoints(this.profitSeries!, this.drawnBars, this.bars, changedIndices, (bar: Bar) => this.getProfitData(bar));

    if (this.positionSizeChecked) {
      drawChangedPoints(this.openPositionSizeSeries!, this.drawnBars, this.bars, changedIndices, (bar: Bar) =>
        this.getPositionSizeData(bar),
      );
    }

    this.indicatorSeriesService.drawChangedBars(this.chart, this.drawnBars, this.bars, changedIndices);
    this.drawMarkersAndCharting();
    this.setFinalProfits();
    this.updateStats();
    this.drawnBars = this.bars;
  }

  private getChangedBarIndices(): number[] {
    const changedIndices: number[] = [];

    this.bars.forEach((bar: Bar, index: number) => {
      if (bar !== this.drawnBars[index]) changedIndices.push(index);
    });

    return changedIndices;
  }

  private getCandlestickData(bar: Bar): CandlestickData {
    return {
      time: (bar.times.open / 1000) as Time,
      open: bar.prices.open,
      high: bar.prices.high,
      low: bar.prices.low,
      close: bar.prices.close,
    };
  }

  private getProfitData(bar: Bar): LineData {
    const currentProfit: number = getBarProfit(bar, this.includeTradingCosts);
    const color: string = currentProfit === 0 ? 'rgba(255,255,255,0.3)' : currentProfit > 0 ? 'rgba(0,255,0,0.3)' : 'rgba(255,77,77,0.3)';
    return { time: (bar.times.open / 1000) as Time, value: currentProfit, color };
  }

  private getPositionSizeData(bar: Bar): BaselineData {
    return { time: (bar.times.open / 1000) as Time, value: bar.backtest.openPositionSize! };
  }

  private initOpenPositionSizeSeries(): void {
    if (!this.openPositionSizeSeries) {
      this.openPositionSizeSeries = this.chart.addSeries(BaselineSeries, {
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
  }

  private drawCandlestickSeries(): void {
    if (!this.candlestickSeries) {
      this.candlestickSeries = this.chart.addSeries(CandlestickSeries, {
        priceScaleId: 'right',
        priceLineVisible: false,
        lastValueVisible: false,
      });

      this.seriesMarkersPlugin = createSeriesMarkers(this.candlestickSeries, []);
      this.trendLinesPrimitive = new TrendLinesPrimitive();
      this.candlestickSeries.attachPrimitive(this.trendLinesPrimitive);
      this.compactCirclePrimitive = new CompactCirclePrimitive();
      this.candlestickSeries.attachPrimitive(this.compactCirclePrimitive);
      this.watermarkPrimitive = new WatermarkPrimitive();
      this.candlestickSeries.attachPrimitive(this.watermarkPrimitive);
      this.watermarkPrimitive.setConfig(this.bars[0].symbol, this.bars[0].exchange, this.isMulti);
    }

    this.candlestickSeries.setData(this.bars.map((bar: Bar) => this.getCandlestickData(bar)));
  }

  private drawProfitSeries(): void {
    if (this.profitSeries) this.chart.removeSeries(this.profitSeries);

    this.profitSeries = this.chart.addSeries(LineSeries, {
      priceScaleId: 'left',
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    this.profitSeries.setData(this.bars.map((bar: Bar) => this.getProfitData(bar)));
  }

  private drawMarkersAndCharting(): void {
    this.markersChartingService.drawAll(
      this.bars,
      this.chart,
      this.seriesMarkersPlugin!,
      this.compactCirclePrimitive!,
      this.trendLinesPrimitive,
      this.isMulti,
      this.showCharting,
    );
  }

  private drawOpenPositionSize(): void {
    if (this.positionSizeChecked) {
      this.setOpenPositionSizeSeriesData();
    } else if (this.openPositionSizeSeries) {
      this.openPositionSizeSeries.setData([]);
    }
  }

  private setOpenPositionSizeSeriesData(): void {
    if (this.openPositionSizeSeries) {
      this.openPositionSizeSeries.setData(this.bars.map((bar: Bar) => this.getPositionSizeData(bar)));
    }
  }

  private formatTimeByTimeframe(time: UTCTimestamp): string {
    const unit = this.config.timeframe.slice(-1);
    const date = new Date(time * 1000);
    const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
    const day = date.getDate().toString().padStart(2, '0');
    const month = this.months[date.getMonth()];
    const shortYear = date.getFullYear().toString().slice(-2);
    const dateText = `${weekday} ${day} ${month} '${shortYear}`;

    if (unit === 'm') {
      const h = date.getHours().toString().padStart(2, '0');
      const m = date.getMinutes().toString().padStart(2, '0');
      return `${dateText}   ${h}:${m}`;
    } else if (unit === 'h') {
      const h = date.getHours().toString().padStart(2, '0');
      return `${dateText}   ${h}:00`;
    }

    return dateText;
  }

  private applyDarkTheme(chart: IChartApi): void {
    chart.applyOptions({
      layout: { background: { color: '#1a1a1a' }, textColor: '#FFFFFF' },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.0)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.0)' },
      },
      crosshair: {
        vertLine: { color: '#FFFFFF', labelBackgroundColor: '#303030' },
        horzLine: { color: '#FFFFFF', labelBackgroundColor: '#303030' },
        mode: CrosshairMode.Normal,
      },
      localization: {
        timeFormatter: (time: UTCTimestamp) => this.formatTimeByTimeframe(time),
        priceFormatter: (price: number) => this.formatPrice(price),
      },
      timeScale: {
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
          const ts = time as UTCTimestamp;
          const date = new Date(ts * 1000);
          const unit = this.config.timeframe.slice(-1);
          if (tickMarkType === TickMarkType.Year) return date.getFullYear().toString();
          if (tickMarkType === TickMarkType.Month) return `${this.months[date.getMonth()]} ${date.getFullYear()}`;
          if (tickMarkType === TickMarkType.DayOfMonth) return `${date.getDate()} ${this.months[date.getMonth()]}`;
          const h = date.getHours().toString().padStart(2, '0');
          const m = date.getMinutes().toString().padStart(2, '0');
          return unit === 'm' ? `${h}:${m}` : `${h}:00`;
        },
      },
    });
  }

  private formatPrice(price: number): string {
    if (price >= 1000 && price % 1000 === 0) return price / 1000 + 'k';
    if (Math.abs(price) >= 1000) return Math.round(price).toLocaleString('en-US');
    if (price % 1 === 0) return price.toFixed(0);
    return price.toFixed(2);
  }

  private updateStats(): void {
    this.stats = this.statsService.calcStats(this.bars, this.finalProfit[0], this.includeTradingCosts);
    this.statsCharts = createStatsCharts(this.stats);
  }

  private setFinalProfits(): void {
    const finalBar = this.bars.at(-1)!;
    this.finalProfit = [getBarProfit(finalBar, this.includeTradingCosts)];
  }

  private subscribeVisibleRangeChange(): void {
    this.visibleRangeChangeHandler = () => {
      const visibleRange: IRange<Time> | null = this.chart.timeScale().getVisibleRange();
      const timeRange: number | undefined = visibleRange
        ? (visibleRange.to as UTCTimestamp) - (visibleRange.from as UTCTimestamp)
        : undefined;

      if (timeRange === undefined) return;
      if (this.lastVisibleRangeSize !== undefined && Math.abs(timeRange - this.lastVisibleRangeSize) / this.lastVisibleRangeSize < 0.1)
        return;

      this.lastVisibleRangeSize = timeRange;
      this.markersChartingService.drawMarkers(this.chart, this.seriesMarkersPlugin!, this.compactCirclePrimitive!, this.isMulti);
    };

    this.chart.timeScale().subscribeVisibleLogicalRangeChange(this.visibleRangeChangeHandler);
  }

  private subscribeCrosshairMove(): void {
    this.crosshairMoveHandler = (param: MouseEventParams<Time>) => {
      const index: number = param.logical as number;
      const bar: Bar = this.bars[index];
      this.indicatorSeriesService.setRsiHover(param.hoveredSeries === this.indicatorSeriesService.getRsiSeries());
      this.updateLegend(param, index);
      if (this.isMulti) this.updateCrosshairPrice(param);

      if (bar && this.showCharting) {
        this.markersChartingService.highlightOpenSignals(
          bar,
          this.bars,
          this.seriesMarkersPlugin!,
          this.compactCirclePrimitive!,
          this.chart,
          this.isMulti,
        );
      }

      if (this.showCharting) {
        this.markersChartingService.highlightTrendLines(param, this.trendLinesPrimitive);
      }
    };

    this.chart.subscribeCrosshairMove(this.crosshairMoveHandler);
  }

  private updateCrosshairPrice(param: MouseEventParams<Time>): void {
    const price: number | null = param.point ? this.candlestickSeries.coordinateToPrice(param.point.y) : null;
    this.crosshairPrice.set(price === null ? undefined : { text: this.formatPrice(price), top: param.point!.y });
  }

  private updateLegend(param: MouseEventParams<Time>, index: number): void {
    const ohlc: CandlestickData = param.seriesData.get(this.candlestickSeries) as CandlestickData;

    if (!ohlc) return;

    for (const key in ohlc) {
      if (typeof ohlc[key] === 'number') {
        ohlc[key] = parseFloat(ohlc[key].toFixed(2));
      }
    }

    this.currentOhlc.set(ohlc);
    this.currentIndex.set(index);

    const profitData: LineData = param.seriesData.get(this.profitSeries!) as LineData;
    this.currentProfit.set(profitData ? Number(profitData.value.toFixed(2)) : 0);

    if (this.openPositionSizeSeries) {
      const openPositionSize: BaselineData = param.seriesData.get(this.openPositionSizeSeries) as BaselineData;

      if (openPositionSize) {
        this.openPositionSize.set(Number(openPositionSize.value.toFixed(2)));
      }
    }

    this.currentIndicatorValues.set(this.showIndicators ? this.indicatorSeriesService.getLegendValues(param) : []);
  }
}
