import { Bar, PeriodValue, getPeriodValue } from '@shared';
import {
  BaselineSeries,
  IChartApi,
  ISeriesApi,
  LineData,
  LineSeries,
  LineSeriesPartialOptions,
  MouseEventParams,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { ChartBollingerBandsSeries, ChartIndicatorPresence, ChartLegendValue } from '@interfaces';
import { getBarTime } from '../chart-time';
import { drawChangedPoints } from '../draw-changed-points';
import { createPriceFormat } from '../price-format';

export class IndicatorSeriesService {
  private readonly emaSeries = new Map<number, ISeriesApi<'Line'>>();
  private readonly smaSeries = new Map<number, ISeriesApi<'Line'>>();
  private bbSeries: ChartBollingerBandsSeries | undefined;
  private rsiSeries: ISeriesApi<'Line'> | undefined;
  private atrSeries: ISeriesApi<'Line'> | undefined;
  private macdHistogramSeries: ISeriesApi<'Baseline'> | undefined;
  private isRsiHovered: boolean = false;
  private isVisible: boolean = true;
  private readonly exponentialFractionDigits: number = 2;

  constructor(
    private readonly chart: IChartApi,
    private readonly priceDecimals: number,
  ) {}

  public draw(bars: Bar[]): void {
    // create series only if not yet present, then always update data
    this.createMissingSeries(this.getIndicatorPresence(bars));

    this.forEachSeries((series, getValue) => {
      const data: LineData[] = bars.map((bar: Bar) => this.getLineData(bar, getValue(bar))).filter((point) => point !== undefined);
      series.setData(data);
    });

    this.applyVisibility();
  }

  public drawChangedBars(drawnBars: Bar[], bars: Bar[], changedIndices: number[]): void {
    const changedBars: Bar[] = changedIndices.map((index: number) => bars[index]);

    if (this.hasMissingSeries(this.getIndicatorPresence(changedBars))) {
      this.draw(bars);
    } else {
      this.forEachSeries((series, getValue) =>
        drawChangedPoints(series, drawnBars, bars, changedIndices, (bar: Bar) => this.getLineData(bar, getValue(bar))),
      );
    }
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
    this.applyVisibility();
  }

  public getLegendValues(param: MouseEventParams<Time>): ChartLegendValue[] {
    const legendValues: (ChartLegendValue | undefined)[] = [];
    this.emaSeries.forEach((series, period) => legendValues.push(this.getLegendValue(param, `EMA${period}`, [series], this.priceDecimals)));
    this.smaSeries.forEach((series, period) => legendValues.push(this.getLegendValue(param, `SMA${period}`, [series], this.priceDecimals)));

    if (this.bbSeries) {
      legendValues.push(
        this.getLegendValue(param, 'BB', [this.bbSeries.upper, this.bbSeries.middle, this.bbSeries.lower], this.priceDecimals),
      );
    }

    if (this.rsiSeries) legendValues.push(this.getLegendValue(param, 'RSI', [this.rsiSeries]));
    if (this.atrSeries) legendValues.push(this.getLegendValue(param, 'ATR', [this.atrSeries]));
    if (this.macdHistogramSeries) legendValues.push(this.getLegendValue(param, 'MACD', [this.macdHistogramSeries], 4));
    return legendValues.filter((legendValue) => legendValue !== undefined);
  }

  private getLegendValue(
    param: MouseEventParams<Time>,
    label: string,
    seriesList: ISeriesApi<SeriesType>[],
    fractionDigits: number = 2,
  ): ChartLegendValue | undefined {
    const points = seriesList.map((series: ISeriesApi<SeriesType>) => param.seriesData.get(series) as LineData | undefined);
    if (points.some((point) => point === undefined)) return undefined;
    return { label, value: points.map((point) => this.formatIndicatorValue(point!.value, fractionDigits)).join(' / ') };
  }

  private formatIndicatorValue(value: number, fractionDigits: number): string {
    const fixedValue: string = value.toFixed(fractionDigits);
    return Number(fixedValue) === 0 && value !== 0 ? value.toExponential(this.exponentialFractionDigits) : fixedValue;
  }

  private createMissingSeries(presence: ChartIndicatorPresence): void {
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

  private applyVisibility(): void {
    this.forEachSeries((series, _getValue) => series.applyOptions({ visible: this.isVisible }));
  }

  private getIndicatorPresence(bars: Bar[]): ChartIndicatorPresence {
    const presence: ChartIndicatorPresence = {
      emaPeriods: new Set<number>(),
      smaPeriods: new Set<number>(),
      hasRsi: false,
      hasAtr: false,
      hasMacd: false,
      hasBb: false,
    };

    for (const bar of bars) {
      bar.indicators?.ema?.forEach((ema: PeriodValue) => presence.emaPeriods.add(ema.period));
      bar.indicators?.sma?.forEach((sma: PeriodValue) => presence.smaPeriods.add(sma.period));
      if (bar.indicators?.rsi !== undefined) presence.hasRsi = true;
      if (bar.indicators?.atr !== undefined) presence.hasAtr = true;
      if (bar.indicators?.macd) presence.hasMacd = true;
      if (bar.indicators?.bb) presence.hasBb = true;
    }

    return presence;
  }

  private hasMissingSeries(presence: ChartIndicatorPresence): boolean {
    return (
      [...presence.emaPeriods].some((period: number) => !this.emaSeries.has(period)) ||
      [...presence.smaPeriods].some((period: number) => !this.smaSeries.has(period)) ||
      (presence.hasBb && !this.bbSeries) ||
      (presence.hasRsi && !this.rsiSeries) ||
      (presence.hasAtr && !this.atrSeries) ||
      (presence.hasMacd && !this.macdHistogramSeries)
    );
  }

  private forEachSeries(
    callback: (series: ISeriesApi<'Line'> | ISeriesApi<'Baseline'>, getValue: (bar: Bar) => number | undefined) => void,
  ): void {
    this.emaSeries.forEach((series, period) => callback(series, (bar: Bar) => getPeriodValue(bar.indicators?.ema, period)));
    this.smaSeries.forEach((series, period) => callback(series, (bar: Bar) => getPeriodValue(bar.indicators?.sma, period)));

    if (this.bbSeries) {
      callback(this.bbSeries.upper, (bar: Bar) => bar.indicators?.bb?.upper);
      callback(this.bbSeries.middle, (bar: Bar) => bar.indicators?.bb?.middle);
      callback(this.bbSeries.lower, (bar: Bar) => bar.indicators?.bb?.lower);
    }

    if (this.rsiSeries) callback(this.rsiSeries, (bar: Bar) => bar.indicators?.rsi?.value);
    if (this.atrSeries) callback(this.atrSeries, (bar: Bar) => bar.indicators?.atr);
    if (this.macdHistogramSeries) callback(this.macdHistogramSeries, (bar: Bar) => bar.indicators?.macd?.histogram);
  }

  private getLineData(bar: Bar, value: number | undefined): LineData | undefined {
    return value === undefined ? undefined : { time: getBarTime(bar), value };
  }
}
