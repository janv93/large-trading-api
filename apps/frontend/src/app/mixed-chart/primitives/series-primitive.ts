import {
  IChartApiBase,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';

export abstract class SeriesPrimitive implements ISeriesPrimitive<Time> {
  protected chart: IChartApiBase<Time> | null = null;
  protected series: ISeriesApi<SeriesType, Time> | null = null;
  protected requestUpdate: (() => void) | null = null;

  /**
   * Lifecycle hook called automatically by lightweight-charts when attachPrimitive() is invoked.
   * Provides references needed by updateAllViews() to convert data to coordinates and request redraws.
   */
  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  /**
   * Lifecycle hook called automatically by lightweight-charts when detachPrimitive() is invoked.
   * Cleans up references to allow garbage collection.
   */
  public detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  public abstract updateAllViews(): void;

  public abstract paneViews(): readonly IPrimitivePaneView[];
}
