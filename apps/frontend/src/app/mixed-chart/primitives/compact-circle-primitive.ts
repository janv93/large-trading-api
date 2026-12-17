import { IPrimitivePaneView, IPrimitivePaneRenderer, PrimitivePaneViewZOrder, Time } from 'lightweight-charts';
import { ChartCompactCircleMarker, ChartRenderedCompactCircle } from '@interfaces';
import { getVisibleItems } from '../visible-items';
import { SeriesPrimitive } from './series-primitive';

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

export class CompactCirclePrimitive extends SeriesPrimitive {
  private paneView = new CompactCirclePaneView();
  private markers: ChartCompactCircleMarker[] = [];

  public setMarkers(markers: ChartCompactCircleMarker[]): void {
    this.markers = markers;
    this.requestUpdate?.();
  }

  public updateAllViews(): void {
    if (!this.chart || !this.series) return;
    const timeScale = this.chart.timeScale();
    const circles: ChartRenderedCompactCircle[] = [];

    for (const marker of getVisibleItems(this.markers, timeScale.getVisibleRange())) {
      const x = timeScale.timeToCoordinate(marker.time as Time);
      const y = this.series.priceToCoordinate(marker.price);
      if (x !== null && y !== null) circles.push({ x, y, isBelowBar: marker.isBelowBar, color: marker.color });
    }

    this.paneView.update(circles);
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }
}
