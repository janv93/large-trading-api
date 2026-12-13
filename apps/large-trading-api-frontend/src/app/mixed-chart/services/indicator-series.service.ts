import { Bar } from '@shared';
import { BaselineData, BaselineSeries, IChartApi, ISeriesApi, LineData, LineSeries, MouseEventParams, Time } from 'lightweight-charts';
import { ChartIndicatorPresence } from '../../interfaces';
import { drawChangedPoints } from '../draw-changed-points';

export class IndicatorSeriesService {
  private emaSeries: Map<number, ISeriesApi<'Line'>> = new Map();
  private smaSeries: Map<number, ISeriesApi<'Line'>> = new Map();
  private bbSeries:
    | {
        upper: ISeriesApi<'Line'>;
        middle: ISeriesApi<'Line'>;
        lower: ISeriesApi<'Line'>;
      }
    | undefined;
  private rsiSeries: ISeriesApi<'Line'> | undefined;
  private rsiHovered: boolean = false;
  private atrSeries: ISeriesApi<'Line'> | undefined;
  private macdHistogramSeries: ISeriesApi<'Baseline'> | undefined;
  private isVisible: boolean = true;

  public draw(chart: IChartApi, bars: Bar[]): void {
    const { emaPeriods, smaPeriods, hasRsi, hasAtr, hasMacd, hasBb }: ChartIndicatorPresence = this.getIndicatorPresence(bars);

    // remove series for indicators/periods no longer present
    this.emaSeries.forEach((series, period) => {
      if (!emaPeriods.has(period)) {
        chart.removeSeries(series);
        this.emaSeries.delete(period);
      }
    });
    this.smaSeries.forEach((series, period) => {
      if (!smaPeriods.has(period)) {
        chart.removeSeries(series);
        this.smaSeries.delete(period);
      }
    });
    if (this.bbSeries && !hasBb) {
      chart.removeSeries(this.bbSeries.upper);
      chart.removeSeries(this.bbSeries.middle);
      chart.removeSeries(this.bbSeries.lower);
      this.bbSeries = undefined;
    }

    if (this.rsiSeries && !hasRsi) {
      chart.removeSeries(this.rsiSeries);
      this.rsiSeries = undefined;
    }
    if (this.atrSeries && !hasAtr) {
      chart.removeSeries(this.atrSeries);
      this.atrSeries = undefined;
    }
    if (this.macdHistogramSeries && !hasMacd) {
      chart.removeSeries(this.macdHistogramSeries);
      this.macdHistogramSeries = undefined;
    }

    // create series only if not yet present, then always update data
    const emaColors: string[] = ['#FFD700', '#FF8C00', '#FF4500', '#FF1493'];

    Array.from(emaPeriods)
      .sort((a, b) => a - b)
      .forEach((period: number, i: number) => {
        if (!this.emaSeries.has(period)) {
          const series: ISeriesApi<'Line'> = chart.addSeries(LineSeries, {
            priceScaleId: 'right',
            color: emaColors[i % emaColors.length],
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });

          this.emaSeries.set(period, series);
        }
      });

    const smaColors: string[] = ['#00BFFF', '#00FA9A', '#7B68EE', '#20B2AA'];

    Array.from(smaPeriods)
      .sort((a, b) => a - b)
      .forEach((period: number, i: number) => {
        if (!this.smaSeries.has(period)) {
          const series: ISeriesApi<'Line'> = chart.addSeries(LineSeries, {
            priceScaleId: 'right',
            color: smaColors[i % smaColors.length],
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });

          this.smaSeries.set(period, series);
        }
      });

    if (hasBb && !this.bbSeries) {
      const upperSeries: ISeriesApi<'Line'> = chart.addSeries(LineSeries, {
        priceScaleId: 'right',
        color: 'rgba(255, 100, 100, 0.7)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      const middleSeries: ISeriesApi<'Line'> = chart.addSeries(LineSeries, {
        priceScaleId: 'right',
        color: 'rgba(200, 200, 200, 0.5)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      const lowerSeries: ISeriesApi<'Line'> = chart.addSeries(LineSeries, {
        priceScaleId: 'right',
        color: 'rgba(100, 200, 100, 0.7)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });

      this.bbSeries = {
        upper: upperSeries,
        middle: middleSeries,
        lower: lowerSeries,
      };
    }

    if (hasRsi && !this.rsiSeries) {
      this.rsiSeries = chart.addSeries(LineSeries, {
        priceScaleId: 'rsi',
        color: 'rgba(155, 89, 182, 0.4)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        // skip the O(n) visible-range data scan — return fixed range immediately
        autoscaleInfoProvider: () => ({
          priceRange: { minValue: 0, maxValue: 100 },
        }),
      });

      chart.priceScale('rsi').applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } });
    }

    if (hasAtr && !this.atrSeries) {
      this.atrSeries = chart.addSeries(LineSeries, {
        priceScaleId: 'atr',
        color: '#1ABC9C',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });

      chart.priceScale('atr').applyOptions({ visible: false });
    }

    if (hasMacd && !this.macdHistogramSeries) {
      this.macdHistogramSeries = chart.addSeries(BaselineSeries, {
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

      chart.priceScale('macd').applyOptions({ visible: false });
    }

    this.forEachSeries((series, getValue) => {
      const data: LineData[] = bars.map((bar: Bar) => this.getLineData(bar, getValue(bar))).filter((point) => point !== undefined);
      series.setData(data);
    });

    this.applyVisibility();
  }

  public drawChangedBars(chart: IChartApi, drawnBars: Bar[], bars: Bar[], changedIndices: number[]): void {
    const changedBars: Bar[] = changedIndices.map((index: number) => bars[index]);

    if (this.hasMissingSeries(changedBars)) {
      this.draw(chart, bars);
    } else {
      this.forEachSeries((series, getValue) =>
        drawChangedPoints(series, drawnBars, bars, changedIndices, (bar: Bar) => this.getLineData(bar, getValue(bar))),
      );
    }
  }

  public getRsiSeries(): ISeriesApi<'Line'> | undefined {
    return this.rsiSeries;
  }

  public setRsiHover(hovered: boolean): void {
    if (!this.rsiSeries || this.rsiHovered === hovered) return;
    this.rsiHovered = hovered;
    this.rsiSeries.applyOptions(
      hovered ? { color: 'rgba(155, 89, 182, 1.0)', lineWidth: 2 } : { color: 'rgba(155, 89, 182, 0.4)', lineWidth: 1 },
    );
  }

  public setVisible(isVisible: boolean): void {
    this.isVisible = isVisible;
    this.applyVisibility();
  }

  public getLegendValues(param: MouseEventParams<Time>): { label: string; value: string }[] {
    const values: { label: string; value: string }[] = [];

    this.emaSeries.forEach((series, period) => {
      const d = param.seriesData.get(series) as LineData;
      if (d) values.push({ label: `EMA${period}`, value: d.value.toFixed(2) });
    });
    this.smaSeries.forEach((series, period) => {
      const d = param.seriesData.get(series) as LineData;
      if (d) values.push({ label: `SMA${period}`, value: d.value.toFixed(2) });
    });
    if (this.bbSeries) {
      const upper = param.seriesData.get(this.bbSeries.upper) as LineData;
      const middle = param.seriesData.get(this.bbSeries.middle) as LineData;
      const lower = param.seriesData.get(this.bbSeries.lower) as LineData;

      if (upper && middle && lower) {
        values.push({
          label: 'BB',
          value: `${upper.value.toFixed(2)} / ${middle.value.toFixed(2)} / ${lower.value.toFixed(2)}`,
        });
      }
    }
    if (this.rsiSeries) {
      const d = param.seriesData.get(this.rsiSeries) as LineData;
      if (d) values.push({ label: 'RSI', value: d.value.toFixed(2) });
    }
    if (this.atrSeries) {
      const d = param.seriesData.get(this.atrSeries) as LineData;
      if (d) values.push({ label: 'ATR', value: d.value.toFixed(2) });
    }
    if (this.macdHistogramSeries) {
      const d = param.seriesData.get(this.macdHistogramSeries) as BaselineData;
      if (d) values.push({ label: 'MACD', value: d.value.toFixed(4) });
    }

    return values;
  }

  private applyVisibility(): void {
    this.forEachSeries((series) => series.applyOptions({ visible: this.isVisible }));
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

    bars.forEach((bar: Bar) => {
      if (!bar.indicators) return;
      if (bar.indicators.ema) Object.keys(bar.indicators.ema).forEach((p) => presence.emaPeriods.add(Number(p)));
      if (bar.indicators.sma) Object.keys(bar.indicators.sma).forEach((p) => presence.smaPeriods.add(Number(p)));
      if (bar.indicators.rsi !== undefined) presence.hasRsi = true;
      if (bar.indicators.atr !== undefined) presence.hasAtr = true;
      if (bar.indicators.macd) presence.hasMacd = true;
      if (bar.indicators.bb) presence.hasBb = true;
    });

    return presence;
  }

  private hasMissingSeries(bars: Bar[]): boolean {
    const presence: ChartIndicatorPresence = this.getIndicatorPresence(bars);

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
    this.emaSeries.forEach((series, period) => callback(series, (bar: Bar) => bar.indicators?.ema?.[period]));
    this.smaSeries.forEach((series, period) => callback(series, (bar: Bar) => bar.indicators?.sma?.[period]));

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
    return value === undefined ? undefined : { time: (bar.times.open / 1000) as Time, value };
  }
}
