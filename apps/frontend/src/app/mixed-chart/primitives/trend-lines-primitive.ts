import { IPrimitivePaneView, IPrimitivePaneRenderer, IRange, PrimitivePaneViewZOrder } from 'lightweight-charts';
import { ChartRenderedLine, ChartTrendLineSegment } from '@interfaces';
import { ViewportService } from '../services/viewport.service';
import { SeriesPrimitive } from './series-primitive';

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
      const normalLines: ChartRenderedLine[] = this.lines.filter((line: ChartRenderedLine) => !line.isHighlighted);
      const highlightedLines: ChartRenderedLine[] = this.lines.filter((line: ChartRenderedLine) => line.isHighlighted);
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

export class TrendLinesPrimitive extends SeriesPrimitive {
  protected paneView = new TrendLinesPaneView();
  private segments: ChartTrendLineSegment[] = [];
  private renderedLines: ChartRenderedLine[] = [];
  private hoverX: number | null = null;
  private hoverY: number | null = null;

  constructor(private readonly viewport: ViewportService) {
    super();
  }

  public setSegments(segments: ChartTrendLineSegment[]): void {
    this.segments = segments;
    this.requestUpdate?.();
  }

  public setHover(x: number | null, y: number | null): void {
    if (this.hoverX === x && this.hoverY === y) return;
    this.hoverX = x;
    this.hoverY = y;

    const hasHighlightChanged: boolean = this.renderedLines.some(
      (line: ChartRenderedLine) => line.isHighlighted !== this.isHovered(line.x1, line.y1, line.x2, line.y2),
    );

    if (hasHighlightChanged) this.requestUpdate?.();
  }

  protected updatePaneView(): void {
    if (!this.chart || !this.series) return;
    const getX: (barIndex: number) => number = this.viewport.getCoordinateConverter();
    const getY: (price: number) => number | null = this.getPriceCoordinateConverter();
    const visibleRange: IRange<number> | undefined = this.viewport.getVisibleBarRange();
    this.renderedLines = [];

    for (const segment of this.segments) {
      if (visibleRange) {
        // If it starts after the visible range, we can stop entirely
        // assuming segments are sorted by startIndex!
        if (segment.startIndex > visibleRange.to) break;
        // If it ends before the visible range, just skip it
        if (segment.endIndex < visibleRange.from) continue;
      }

      const x1: number = getX(segment.startIndex);
      const y1 = getY(segment.startValue);
      const x2: number = getX(segment.endIndex);
      const y2 = getY(segment.endValue);

      if (y1 !== null && y2 !== null) {
        this.renderedLines.push({ x1, y1, x2, y2, isHighlighted: this.isHovered(x1, y1, x2, y2) });
      }
    }

    this.paneView.update(this.renderedLines);
  }

  private isHovered(x1: number, y1: number, x2: number, y2: number): boolean {
    return this.hoverX !== null && this.hoverY !== null && getPointToSegmentDistance(this.hoverX, this.hoverY, x1, y1, x2, y2) <= 5;
  }
}
