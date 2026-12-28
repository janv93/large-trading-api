import { IPrimitivePaneView, IPrimitivePaneRenderer, PrimitivePaneViewZOrder } from 'lightweight-charts';
import { ChartRenderedSignalPriceLine, ChartSignalPriceLine } from '@interfaces';
import { ViewportService } from '../services/viewport.service';
import { getVisibleItems } from '../visible-items';
import { SeriesPrimitive } from './series-primitive';

class SignalPriceLinesPaneRenderer implements IPrimitivePaneRenderer {
  private readonly OUTLINE_COLOR: string = '#1a1a1a';
  private readonly LINE_THICKNESS: number = 2;
  private readonly HIGHLIGHTED_LINE_THICKNESS: number = 3;
  private readonly HIGHLIGHT_GLOW_BLUR: number = 8;

  constructor(
    private readonly lines: ChartRenderedSignalPriceLine[],
    private readonly barSpacing: number,
  ) {}

  public draw(target: any): void {
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }: any) => {
      const candlestickWidth: number = this.getCandlestickWidth(horizontalPixelRatio);

      const linesInDrawOrder: ChartRenderedSignalPriceLine[] = [...this.lines].sort(
        (a: ChartRenderedSignalPriceLine, b: ChartRenderedSignalPriceLine) => Number(a.isHighlighted) - Number(b.isHighlighted),
      );

      for (const line of linesInDrawOrder) this.drawLine(context, line, candlestickWidth, horizontalPixelRatio, verticalPixelRatio);
    });
  }

  private drawLine(
    context: CanvasRenderingContext2D,
    line: ChartRenderedSignalPriceLine,
    candlestickWidth: number,
    horizontalPixelRatio: number,
    verticalPixelRatio: number,
  ): void {
    const leftEdge: number = this.getCandlestickLeftEdge(line.x, candlestickWidth, horizontalPixelRatio);
    const width: number = this.getCandlestickRightEdge(line.x, candlestickWidth, horizontalPixelRatio) - leftEdge + 1;
    const lineThickness: number = line.isHighlighted ? this.HIGHLIGHTED_LINE_THICKNESS : this.LINE_THICKNESS;
    const bitmapLineThickness: number = Math.max(1, Math.floor(lineThickness * verticalPixelRatio));
    const bitmapOutlineThickness: number = Math.max(1, Math.floor(verticalPixelRatio));
    const top: number = Math.round(line.y * verticalPixelRatio) - Math.floor(bitmapLineThickness / 2);
    context.fillStyle = this.OUTLINE_COLOR;
    context.fillRect(leftEdge, top - bitmapOutlineThickness, width, bitmapLineThickness + 2 * bitmapOutlineThickness);
    context.save();
    if (line.isHighlighted) context.shadowBlur = this.HIGHLIGHT_GLOW_BLUR * verticalPixelRatio;
    this.fillColorParts(context, line.colors, leftEdge, top, width, bitmapLineThickness);
    context.restore();
  }

  private fillColorParts(
    context: CanvasRenderingContext2D,
    colors: string[],
    left: number,
    top: number,
    width: number,
    height: number,
  ): void {
    colors.forEach((color: string, colorIndex: number) => {
      const partLeft: number = left + Math.floor((width * colorIndex) / colors.length);
      const partRight: number = left + Math.floor((width * (colorIndex + 1)) / colors.length);
      context.fillStyle = color;
      context.shadowColor = color;
      context.fillRect(partLeft, top, partRight - partLeft, height);
    });
  }

  private getCandlestickLeftEdge(x: number, candlestickWidth: number, horizontalPixelRatio: number): number {
    const rightEdge: number = this.getCandlestickRightEdge(x, candlestickWidth, horizontalPixelRatio);
    const previousRightEdge: number = this.getCandlestickRightEdge(x - this.barSpacing, candlestickWidth, horizontalPixelRatio);
    return Math.min(Math.max(rightEdge - candlestickWidth + 1, previousRightEdge + 1), rightEdge);
  }

  private getCandlestickRightEdge(x: number, candlestickWidth: number, horizontalPixelRatio: number): number {
    return Math.round(x * horizontalPixelRatio) - Math.floor(candlestickWidth * 0.5) + candlestickWidth - 1;
  }

  private getCandlestickWidth(horizontalPixelRatio: number): number {
    const candlestickWidth: number = this.getOptimalCandlestickWidth(horizontalPixelRatio);
    const wickWidth: number = Math.floor(horizontalPixelRatio);
    const hasWickParity: boolean = candlestickWidth % 2 === wickWidth % 2;
    return candlestickWidth >= 2 && !hasWickParity ? candlestickWidth - 1 : candlestickWidth;
  }

  private getOptimalCandlestickWidth(horizontalPixelRatio: number): number {
    if (this.barSpacing >= 2.5 && this.barSpacing <= 4) return Math.floor(3 * horizontalPixelRatio);
    const widthFactor: number = 1 - (0.2 * Math.atan(Math.max(4, this.barSpacing) - 4)) / (Math.PI * 0.5);
    const reducedWidth: number = Math.floor(this.barSpacing * widthFactor * horizontalPixelRatio);
    const fullWidth: number = Math.floor(this.barSpacing * horizontalPixelRatio);
    return Math.max(Math.floor(horizontalPixelRatio), Math.min(reducedWidth, fullWidth));
  }
}

class SignalPriceLinesPaneView implements IPrimitivePaneView {
  private paneRenderer = new SignalPriceLinesPaneRenderer([], 0);

  public update(lines: ChartRenderedSignalPriceLine[], barSpacing: number): void {
    this.paneRenderer = new SignalPriceLinesPaneRenderer(lines, barSpacing);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'normal';
  }

  public renderer(): IPrimitivePaneRenderer {
    return this.paneRenderer;
  }
}

export class SignalPriceLinesPrimitive extends SeriesPrimitive {
  private paneView = new SignalPriceLinesPaneView();
  private lines: ChartSignalPriceLine[] = [];
  private hoveredSignalMarkerId: string | undefined;

  constructor(private readonly viewport: ViewportService) {
    super();
  }

  public setLines(lines: ChartSignalPriceLine[]): void {
    this.lines = lines;
    this.requestUpdate?.();
  }

  public setHoveredSignalMarkerId(hoveredSignalMarkerId: string | undefined): void {
    if (hoveredSignalMarkerId !== this.hoveredSignalMarkerId) {
      this.hoveredSignalMarkerId = hoveredSignalMarkerId;
      this.requestUpdate?.();
    }
  }

  public updateAllViews(): void {
    if (!this.chart || !this.series) return;
    const getX: (barIndex: number) => number = this.viewport.getCoordinateConverter();
    const renderedLines: ChartRenderedSignalPriceLine[] = [];

    for (const line of getVisibleItems(this.lines, this.viewport.getVisibleBarRange())) {
      const y = this.series.priceToCoordinate(line.price);
      if (y !== null) renderedLines.push({ x: getX(line.barIndex), y, colors: line.colors, isHighlighted: this.isHoveredLine(line) });
    }

    this.paneView.update(renderedLines, this.chart.timeScale().options().barSpacing);
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  private isHoveredLine(line: ChartSignalPriceLine): boolean {
    return this.hoveredSignalMarkerId !== undefined && line.signalMarkerIds.includes(this.hoveredSignalMarkerId);
  }
}
