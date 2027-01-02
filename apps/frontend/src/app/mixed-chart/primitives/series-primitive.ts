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
  protected abstract paneView: IPrimitivePaneView;
  private isPaneViewOutdated: boolean = false;

  /**
   * Lifecycle hook called automatically by lightweight-charts when attachPrimitive() is invoked.
   * Provides references needed by updatePaneView() to convert data to coordinates and request redraws.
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

  public updateAllViews(): void {
    this.isPaneViewOutdated = true;
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    if (this.isPaneViewOutdated) {
      this.isPaneViewOutdated = false;
      this.updatePaneView();
    }

    return [this.paneView];
  }

  protected abstract updatePaneView(): void;

  // Using the same pixel distance per price unit assumes a linear price scale.
  protected getPriceCoordinateConverter(): (price: number) => number | null {
    const zeroPriceY: number | null = this.series!.priceToCoordinate(0);
    const onePriceY: number | null = this.series!.priceToCoordinate(1);
    return (price: number) => (zeroPriceY === null || onePriceY === null ? null : zeroPriceY + price * (onePriceY - zeroPriceY));
  }
}
