import { Bars, NumberColumn, NumberColumnsByPeriod } from '@shared';
import { AutoscaleInfo, BaselineSeries, IChartApi, ISeriesApi, LineSeries, LineSeriesPartialOptions, SeriesType } from 'lightweight-charts';
import { ChartBollingerBandsSeries, ChartIndicatorPresence, ChartLegendValue } from '@interfaces';
import { createPriceFormat } from '../price-format';
import { ViewportService } from './viewport.service';

export class IndicatorSeriesService {
  private readonly emaSeries = new Map<number, ISeriesApi<'Line'>>();
  private readonly smaSeries = new Map<number, ISeriesApi<'Line'>>();
  private bbSeries: ChartBollingerBandsSeries | undefined;
  private rsiSeries: ISeriesApi<'Line'> | undefined;
  private atrSeries: ISeriesApi<'Line'> | undefined;
  private macdHistogramSeries: ISeriesApi<'Baseline'> | undefined;
  private isRsiHovered: boolean = false;
  private isVisible: boolean = true;
  private readonly EXPONENTIAL_FRACTION_DIGITS: number = 2;

  constructor(
    private readonly chart: IChartApi,
    private readonly viewport: ViewportService,
    private readonly priceDecimals: number,
  ) {}

  public draw(bars: Bars): void {
    // create series only if not yet present, then always update data
    this.createMissingSeries(bars);

    this.forEachSeries((series, getValues) => {
      const values: NumberColumn | undefined = this.isVisible ? getValues(bars) : undefined;
      series.setData(values ? this.viewport.barWindow.getLinePoints(bars, values) : []);
      if (values && series !== this.rsiSeries) this.fitScaleToBars(series, values);
    });

    this.applyVisibility();
  }

  public clear(): void {
    this.forEachSeries((series, _getValues) => series.setData([]));
  }

  public setHoveredSeries(hoveredSeries: ISeriesApi<SeriesType> | undefined): void {
    const isRsiHovered: boolean = this.rsiSeries !== undefined && hoveredSeries === this.rsiSeries;
    if (!this.rsiSeries || isRsiHovered === this.isRsiHovered) return;
    this.isRsiHovered = isRsiHovered;

    const rsiOptions: LineSeriesPartialOptions = isRsiHovered
      ? { color: 'rgba(155, 89, 182, 1.0)', lineWidth: 2 }
      : { color: 'rgba(155, 89, 182, 0.4)', lineWidth: 1 };

    this.rsiSeries.applyOptions(rsiOptions);
  }

  public setVisible(isVisible: boolean): void {
    this.isVisible = isVisible;
  }

  public getLegendValues(bars: Bars, i: number): ChartLegendValue[] {
    const legendValues: (ChartLegendValue | undefined)[] = [];

    this.emaSeries.forEach((_series, period) =>
      legendValues.push(this.getLegendValue(i, `EMA${period}`, [bars.emas.get(period)], this.priceDecimals)),
    );

    this.smaSeries.forEach((_series, period) =>
      legendValues.push(this.getLegendValue(i, `SMA${period}`, [bars.smas.get(period)], this.priceDecimals)),
    );

    legendValues.push(
      this.getLegendValue(i, 'BB', [bars.upperBollingerBands, bars.middleBollingerBands, bars.lowerBollingerBands], this.priceDecimals),
      this.getLegendValue(i, 'RSI', [bars.rsis]),
      this.getLegendValue(i, 'ATR', [bars.atrs]),
      this.getLegendValue(i, 'MACD', [bars.macdHistograms], 4),
    );

    return legendValues.filter((legendValue) => legendValue !== undefined);
  }

  public createMissingSeries(bars: Bars): void {
    const presence: ChartIndicatorPresence = this.getIndicatorPresence(bars);
    this.createMissingPeriodSeries(this.emaSeries, presence.emaPeriods, ['#FFD700', '#FF8C00', '#FF4500', '#FF1493']);
    this.createMissingPeriodSeries(this.smaSeries, presence.smaPeriods, ['#00BFFF', '#00FA9A', '#7B68EE', '#20B2AA']);

    if (presence.hasBb && !this.bbSeries) {
      this.bbSeries = {
        upper: this.createPriceLineSeries('rgba(255, 100, 100, 0.7)'),
        middle: this.createPriceLineSeries('rgba(200, 200, 200, 0.5)'),
        lower: this.createPriceLineSeries('rgba(100, 200, 100, 0.7)'),
      };
    }

    if (presence.hasRsi && !this.rsiSeries) {
      this.rsiSeries = this.createLineSeries({
        priceScaleId: 'rsi',
        color: 'rgba(155, 89, 182, 0.4)',
        // skip the O(n) visible-range data scan — return fixed range immediately
        autoscaleInfoProvider: () => ({
          priceRange: { minValue: 0, maxValue: 100 },
        }),
      });

      this.chart.priceScale('rsi').applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } });
    }

    if (presence.hasAtr && !this.atrSeries) {
      this.atrSeries = this.createLineSeries({ priceScaleId: 'atr', color: '#1ABC9C' });
      this.chart.priceScale('atr').applyOptions({ visible: false });
    }

    if (presence.hasMacd && !this.macdHistogramSeries) {
      this.macdHistogramSeries = this.chart.addSeries(BaselineSeries, {
        priceScaleId: 'macd',
        baseValue: { type: 'price', price: 0 },
        lineWidth: 1,
        topLineColor: 'rgba(100, 180, 255, 0.5)',
        topFillColor1: 'rgba(100, 180, 255, 0.25)',
        topFillColor2: 'rgba(100, 180, 255, 0.25)',
        bottomLineColor: 'rgba(255, 160, 50, 0.5)',
        bottomFillColor1: 'rgba(255, 160, 50, 0.25)',
        bottomFillColor2: 'rgba(255, 160, 50, 0.25)',
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });

      this.chart.priceScale('macd').applyOptions({ visible: false });
    }
  }

  private getLegendValue(
    i: number,
    label: string,
    columns: (NumberColumn | undefined)[],
    fractionDigits: number = 2,
  ): ChartLegendValue | undefined {
    if (columns.some((column) => !column?.has(i))) return undefined;
    return { label, value: columns.map((column) => this.formatIndicatorValue(column!.at(i), fractionDigits)).join(' / ') };
  }

  private formatIndicatorValue(value: number, fractionDigits: number): string {
    const fixedValue: string = value.toFixed(fractionDigits);
    return Number(fixedValue) === 0 && value !== 0 ? value.toExponential(this.EXPONENTIAL_FRACTION_DIGITS) : fixedValue;
  }

  private createMissingPeriodSeries(seriesByPeriod: Map<number, ISeriesApi<'Line'>>, periods: Set<number>, colors: string[]): void {
    const sortedPeriods: number[] = [...periods].sort((a: number, b: number) => a - b);

    sortedPeriods.forEach((period: number, index: number) => {
      if (!seriesByPeriod.has(period)) {
        seriesByPeriod.set(period, this.createPriceLineSeries(colors[index % colors.length]));
      }
    });
  }

  private createPriceLineSeries(color: string): ISeriesApi<'Line'> {
    return this.createLineSeries({ priceScaleId: 'right', priceFormat: createPriceFormat(this.priceDecimals), color });
  }

  private createLineSeries(options: LineSeriesPartialOptions): ISeriesApi<'Line'> {
    return this.chart.addSeries(LineSeries, {
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      ...options,
    });
  }

  private fitScaleToBars(series: ISeriesApi<'Line'> | ISeriesApi<'Baseline'>, values: NumberColumn): void {
    series.applyOptions({
      autoscaleInfoProvider: (getPointsAutoscaleInfo: () => AutoscaleInfo | null) =>
        this.viewport.getAutoscaleInfo(values, getPointsAutoscaleInfo),
    });
  }

  private applyVisibility(): void {
    this.forEachSeries((series, _getValues) => series.applyOptions({ visible: this.isVisible }));
  }

  private getIndicatorPresence(bars: Bars): ChartIndicatorPresence {
    return {
      emaPeriods: this.getPeriodsWithValues(bars.emas),
      smaPeriods: this.getPeriodsWithValues(bars.smas),
      hasRsi: !bars.rsis.isEmpty,
      hasAtr: !bars.atrs.isEmpty,
      hasMacd: !bars.macdHistograms.isEmpty,
      hasBb: !bars.middleBollingerBands.isEmpty,
    };
  }

  private getPeriodsWithValues(columnsByPeriod: NumberColumnsByPeriod): Set<number> {
    return new Set([...columnsByPeriod.keys()].filter((period) => !columnsByPeriod.get(period)!.isEmpty));
  }

  private forEachSeries(
    callback: (series: ISeriesApi<'Line'> | ISeriesApi<'Baseline'>, getValues: (bars: Bars) => NumberColumn | undefined) => void,
  ): void {
    this.emaSeries.forEach((series, period) => callback(series, (bars) => bars.emas.get(period)));
    this.smaSeries.forEach((series, period) => callback(series, (bars) => bars.smas.get(period)));

    if (this.bbSeries) {
      callback(this.bbSeries.upper, (bars) => bars.upperBollingerBands);
      callback(this.bbSeries.middle, (bars) => bars.middleBollingerBands);
      callback(this.bbSeries.lower, (bars) => bars.lowerBollingerBands);
    }

    if (this.rsiSeries) callback(this.rsiSeries, (bars) => bars.rsis);
    if (this.atrSeries) callback(this.atrSeries, (bars) => bars.atrs);
    if (this.macdHistogramSeries) callback(this.macdHistogramSeries, (bars) => bars.macdHistograms);
  }
}
