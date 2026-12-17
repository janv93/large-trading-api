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
import { ChartRenderedLine, ChartTrendLineSegment } from '@interfaces';

function getPointToSegmentDistance(pointX: number, pointY: number, x1: number, y1: number, x2: number, y2: number): number {
  const deltaX: number = x2 - x1;
  const deltaY: number = y2 - y1;
  const squaredLength: number = deltaX * deltaX + deltaY * deltaY;
  if (squaredLength === 0) return Math.hypot(pointX - x1, pointY - y1);
  const projection: number = Math.max(0, Math.min(1, ((pointX - x1) * deltaX + (pointY - y1) * deltaY) / squaredLength));
  return Math.hypot(pointX - (x1 + projection * deltaX), pointY - (y1 + projection * deltaY));
}

class TrendLinesPaneRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly lines: ChartRenderedLine[]) {}

  public draw(target: any): void {
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }: any) => {
      const normalLines: ChartRenderedLine[] = this.lines.filter((line: ChartRenderedLine) => !line.highlighted);
      const highlightedLines: ChartRenderedLine[] = this.lines.filter((line: ChartRenderedLine) => line.highlighted);
      context.lineWidth = horizontalPixelRatio;
      this.strokeLines(context, normalLines, '#2196f3', horizontalPixelRatio, verticalPixelRatio);
      this.strokeLines(context, highlightedLines, 'yellow', horizontalPixelRatio, verticalPixelRatio);
    });
  }

  private strokeLines(
    context: CanvasRenderingContext2D,
    lines: ChartRenderedLine[],
    color: string,
    horizontalPixelRatio: number,
    verticalPixelRatio: number,
  ): void {
    context.beginPath();
    context.strokeStyle = color;

    for (const line of lines) {
      context.moveTo(line.x1 * horizontalPixelRatio, line.y1 * verticalPixelRatio);
      context.lineTo(line.x2 * horizontalPixelRatio, line.y2 * verticalPixelRatio);
    }

    context.stroke();
  }
}

class TrendLinesPaneView implements IPrimitivePaneView {
  private paneRenderer = new TrendLinesPaneRenderer([]);

  public update(lines: ChartRenderedLine[]): void {
    this.paneRenderer = new TrendLinesPaneRenderer(lines);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  public renderer(): IPrimitivePaneRenderer {
    return this.paneRenderer;
  }
}

export class TrendLinesPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApiBase<Time> | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private paneView = new TrendLinesPaneView();
  private segments: ChartTrendLineSegment[] = [];
  private hoverX: number | null = null;
  private hoverY: number | null = null;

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

  public setSegments(segments: ChartTrendLineSegment[]): void {
    this.segments = segments;
    this.requestUpdate?.();
  }

  public setHover(x: number | null, y: number | null): void {
    if (this.hoverX === x && this.hoverY === y) return;
    this.hoverX = x;
    this.hoverY = y;
    this.requestUpdate?.();
  }

  public updateAllViews(): void {
    if (!this.chart || !this.series) return;
    const timeScale = this.chart.timeScale();
    const visibleRange = timeScale.getVisibleRange() as { from: number; to: number } | null;
    const lines: ChartRenderedLine[] = [];

    for (const segment of this.segments) {
      if (visibleRange) {
        // If it starts after the visible range, we can stop entirely
        // assuming segments are sorted by startTime!
        if (segment.startTime > visibleRange.to) break;
        // If it ends before the visible range, just skip it
        if (segment.endTime < visibleRange.from) continue;
      }

      const x1 = timeScale.timeToCoordinate(segment.startTime as Time);
      const y1 = this.series.priceToCoordinate(segment.startValue);
      const x2 = timeScale.timeToCoordinate(segment.endTime as Time);
      const y2 = this.series.priceToCoordinate(segment.endValue);

      if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
        lines.push({ x1, y1, x2, y2, highlighted: this.isHovered(x1, y1, x2, y2) });
      }
    }

    this.paneView.update(lines);
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  private isHovered(x1: number, y1: number, x2: number, y2: number): boolean {
    return this.hoverX !== null && this.hoverY !== null && getPointToSegmentDistance(this.hoverX, this.hoverY, x1, y1, x2, y2) <= 5;
  }
}
