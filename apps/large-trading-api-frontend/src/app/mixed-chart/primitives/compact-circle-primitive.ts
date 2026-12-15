import {
  ISeriesPrimitive,
  ISeriesApi,
  IChartApiBase,
  IPrimitivePaneView,
  IPrimitivePaneRenderer,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { ChartCompactCircleMarker, ChartRenderedCompactCircle } from '@interfaces';

class CompactCirclePaneRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly circles: ChartRenderedCompactCircle[]) {}

  public draw(target: any): void {
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }: any) => {
      const pixelRatio: number = Math.min(horizontalPixelRatio, verticalPixelRatio);
      const radius: number = 2 * pixelRatio;
      const offset: number = 5 * pixelRatio;

      this.getCirclesByColor().forEach((circles: ChartRenderedCompactCircle[], color: string) => {
        context.fillStyle = color;
        context.beginPath();

        for (const circle of circles) {
          const x: number = circle.x * horizontalPixelRatio;
          const barY: number = circle.y * verticalPixelRatio;
          const y: number = circle.isBelowBar ? barY + offset : barY - offset;
          context.moveTo(x + radius, y);
          context.arc(x, y, radius, 0, 2 * Math.PI);
        }

        context.fill();
      });
    });
  }

  private getCirclesByColor(): Map<string, ChartRenderedCompactCircle[]> {
    const circlesByColor = new Map<string, ChartRenderedCompactCircle[]>();

    for (const circle of this.circles) {
      if (!circlesByColor.has(circle.color)) circlesByColor.set(circle.color, []);
      circlesByColor.get(circle.color)!.push(circle);
    }

    return circlesByColor;
  }
}

class CompactCirclePaneView implements IPrimitivePaneView {
  private paneRenderer = new CompactCirclePaneRenderer([]);

  public update(circles: ChartRenderedCompactCircle[]): void {
    this.paneRenderer = new CompactCirclePaneRenderer(circles);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'normal';
  }

  public renderer(): IPrimitivePaneRenderer {
    return this.paneRenderer;
  }
}

export class CompactCirclePrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApiBase<Time> | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private paneView = new CompactCirclePaneView();
  private markers: ChartCompactCircleMarker[] = [];

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  public setMarkers(markers: ChartCompactCircleMarker[]): void {
    this.markers = markers;
    this.requestUpdate?.();
  }

  public updateAllViews(): void {
    if (!this.chart || !this.series) return;
    const timeScale = this.chart.timeScale();
    const visibleRange = timeScale.getVisibleRange() as { from: number; to: number } | null;
    const startIndex: number = visibleRange ? this.getFirstMarkerIndexFrom(visibleRange.from) : 0;
    const circles: ChartRenderedCompactCircle[] = [];

    for (let index = startIndex; index < this.markers.length; index++) {
      const marker: ChartCompactCircleMarker = this.markers[index];
      if (visibleRange && marker.time > visibleRange.to) break;
      const x = timeScale.timeToCoordinate(marker.time as Time);
      const y = this.series.priceToCoordinate(marker.price);
      if (x !== null && y !== null) circles.push({ x, y, isBelowBar: marker.isBelowBar, color: marker.color });
    }

    this.paneView.update(circles);
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  private getFirstMarkerIndexFrom(time: number): number {
    let lowIndex: number = 0;
    let highIndex: number = this.markers.length - 1;

    while (lowIndex <= highIndex) {
      const middleIndex: number = (lowIndex + highIndex) >> 1;

      if (this.markers[middleIndex].time < time) {
        lowIndex = middleIndex + 1;
      } else {
        highIndex = middleIndex - 1;
      }
    }

    return lowIndex;
  }
}
