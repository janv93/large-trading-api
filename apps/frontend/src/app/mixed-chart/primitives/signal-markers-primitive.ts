import { IPrimitivePaneView, IPrimitivePaneRenderer, PrimitivePaneViewZOrder, Time } from 'lightweight-charts';
import { ChartRenderedSignalMarker, ChartSignalMarker, ChartSignalMarkerBox } from '@interfaces';
import { getVisibleItems } from '../visible-items';
import { SeriesPrimitive } from './series-primitive';

function haveSameItems(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((item: string) => b.has(item));
}

class SignalMarkersPaneRenderer implements IPrimitivePaneRenderer {
  private readonly LABEL_HEIGHT = 14;
  private readonly ENTRY_WIDTH = 12;
  private readonly MARKER_GAP = 3;
  private readonly CORNER_RADIUS = 4;
  private readonly BACKGROUND_COLOR = '#1a1a1a';

  constructor(
    private readonly markers: ChartRenderedSignalMarker[],
    private readonly fontFamily: string,
    private readonly setDrawnMarkerBoxes: (drawnMarkerBoxes: ChartSignalMarkerBox[]) => void,
  ) {}

  public draw(target: any): void {
    const drawnMarkerBoxes: ChartSignalMarkerBox[] = [];

    target.useMediaCoordinateSpace(({ context, mediaSize }: any) => {
      context.font = `bold 10px ${this.fontFamily}`;
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';

      for (const stack of this.getMarkerStacks()) {
        const { marker, barEdgeY } = stack[0];
        const availableHeight: number = marker.isBelowBar ? mediaSize.height - barEdgeY : barEdgeY;
        const labelSpace: number = stack.length * (this.LABEL_HEIGHT + this.MARKER_GAP);
        let remainingSizeSpace: number = availableHeight - labelSpace;
        let offset: number = this.MARKER_GAP;

        for (const renderedMarker of stack) {
          const box: ChartSignalMarkerBox = this.getMarkerBox(context, renderedMarker, offset, remainingSizeSpace);
          if (renderedMarker.isHighlighted) this.drawHighlightRing(context, box);
          this.drawMarker(context, box);
          drawnMarkerBoxes.push(box);
          offset += box.height + this.MARKER_GAP;
          remainingSizeSpace -= box.height - this.LABEL_HEIGHT;
        }
      }
    });

    this.setDrawnMarkerBoxes(drawnMarkerBoxes);
  }

  private getMarkerStacks(): Iterable<ChartRenderedSignalMarker[]> {
    const stacks = new Map<string, ChartRenderedSignalMarker[]>();

    for (const renderedMarker of this.markers) {
      const { time, isBelowBar } = renderedMarker.marker;
      const key = `${time}:${isBelowBar}`;
      if (!stacks.has(key)) stacks.set(key, []);
      stacks.get(key)!.push(renderedMarker);
    }

    return stacks.values();
  }

  private getMarkerBox(
    context: CanvasRenderingContext2D,
    renderedMarker: ChartRenderedSignalMarker,
    offset: number,
    remainingSizeSpace: number,
  ): ChartSignalMarkerBox {
    const { marker, x, barEdgeY } = renderedMarker;
    const width: number =
      marker.sizeText === undefined ? Math.max(this.LABEL_HEIGHT, Math.ceil(context.measureText(marker.label).width) + 8) : this.ENTRY_WIDTH;
    const sizeHeight: number = marker.sizeText === undefined ? 0 : Math.ceil(context.measureText(marker.sizeText).width) + 6;
    const height: number = this.LABEL_HEIGHT + (sizeHeight <= remainingSizeSpace ? sizeHeight : 0);
    const top: number = marker.isBelowBar ? barEdgeY + offset : barEdgeY - offset - height;

    return { marker, left: Math.round(x - width / 2), top: Math.round(top), width, height };
  }

  private drawHighlightRing(context: CanvasRenderingContext2D, box: ChartSignalMarkerBox): void {
    const OFFSET = 1.5;
    context.beginPath();
    context.roundRect(box.left - OFFSET, box.top - OFFSET, box.width + 2 * OFFSET, box.height + 2 * OFFSET, this.CORNER_RADIUS + OFFSET);
    context.lineWidth = 2;
    context.strokeStyle = 'white';
    context.stroke();
  }

  private drawMarker(context: CanvasRenderingContext2D, box: ChartSignalMarkerBox): void {
    const { marker, left, top, width, height } = box;
    const centerX: number = left + width / 2;
    const labelTop: number = marker.isBelowBar ? top : top + height - this.LABEL_HEIGHT;
    context.beginPath();
    context.roundRect(left, top, width, height, this.CORNER_RADIUS);
    context.fillStyle = marker.color;
    context.fill();

    if (marker.sizeText !== undefined && height > this.LABEL_HEIGHT) {
      this.drawSize(context, box, marker.sizeText);
    }

    this.drawText(context, marker.label, centerX, labelTop + this.LABEL_HEIGHT / 2, this.BACKGROUND_COLOR);
  }

  private drawSize(context: CanvasRenderingContext2D, box: ChartSignalMarkerBox, text: string): void {
    const { marker, left, top, width, height } = box;
    const sizeTop: number = marker.isBelowBar ? top + this.LABEL_HEIGHT : top + 1;
    const sizeHeight: number = height - this.LABEL_HEIGHT - 1;
    const radius: number = this.CORNER_RADIUS - 1;
    const radii: number[] = marker.isBelowBar ? [0, 0, radius, radius] : [radius, radius, 0, 0];
    context.save();
    context.beginPath();
    context.roundRect(left + 1, sizeTop, width - 2, sizeHeight, radii);
    context.fillStyle = this.BACKGROUND_COLOR;
    context.fill();
    context.translate(left + width / 2, sizeTop + sizeHeight / 2);
    if (text.length > 1) context.rotate(-Math.PI / 2);
    this.drawText(context, text, 0, 0, marker.color);
    context.restore();
  }

  private drawText(context: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
    const metrics: TextMetrics = context.measureText(text);
    context.fillStyle = color;
    context.fillText(text, x, y + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2);
  }
}

class SignalMarkersPaneView implements IPrimitivePaneView {
  private drawnMarkerBoxes: ChartSignalMarkerBox[] = [];
  private paneRenderer = this.createRenderer([], '');

  public update(markers: ChartRenderedSignalMarker[], fontFamily: string): void {
    this.paneRenderer = this.createRenderer(markers, fontFamily);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'normal';
  }

  public renderer(): IPrimitivePaneRenderer {
    return this.paneRenderer;
  }

  public getMarkerAt(x: number, y: number): ChartSignalMarker | undefined {
    const markerBoxesTopmostFirst: ChartSignalMarkerBox[] = [...this.drawnMarkerBoxes].reverse();
    return markerBoxesTopmostFirst.find((markerBox: ChartSignalMarkerBox) => this.isInMarkerBox(x, y, markerBox))?.marker;
  }

  private isInMarkerBox(x: number, y: number, markerBox: ChartSignalMarkerBox): boolean {
    return x >= markerBox.left && x <= markerBox.left + markerBox.width && y >= markerBox.top && y <= markerBox.top + markerBox.height;
  }

  private createRenderer(markers: ChartRenderedSignalMarker[], fontFamily: string): SignalMarkersPaneRenderer {
    return new SignalMarkersPaneRenderer(markers, fontFamily, (drawnMarkerBoxes: ChartSignalMarkerBox[]) => {
      this.drawnMarkerBoxes = drawnMarkerBoxes;
    });
  }
}

export class SignalMarkersPrimitive extends SeriesPrimitive {
  private paneView = new SignalMarkersPaneView();
  private markers: ChartSignalMarker[] = [];
  private highlightedMarkerIds = new Set<string>();

  public setMarkers(markers: ChartSignalMarker[]): void {
    this.markers = markers;
    this.requestUpdate?.();
  }

  public setHighlightedMarkerIds(highlightedMarkerIds: Set<string>): void {
    if (!haveSameItems(highlightedMarkerIds, this.highlightedMarkerIds)) {
      this.highlightedMarkerIds = highlightedMarkerIds;
      this.requestUpdate?.();
    }
  }

  public updateAllViews(): void {
    if (!this.chart || !this.series) return;
    const timeScale = this.chart.timeScale();
    const renderedMarkers: ChartRenderedSignalMarker[] = [];

    for (const marker of getVisibleItems(this.markers, timeScale.getVisibleRange())) {
      const x = timeScale.timeToCoordinate(marker.time as Time);
      const barEdgeY = this.series.priceToCoordinate(marker.barEdgePrice);

      if (x !== null && barEdgeY !== null) {
        renderedMarkers.push({ x, barEdgeY, marker, isHighlighted: this.highlightedMarkerIds.has(marker.id) });
      }
    }

    this.paneView.update(renderedMarkers, this.chart.options().layout.fontFamily);
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  public getMarkerAt(x: number, y: number): ChartSignalMarker | undefined {
    return this.paneView.getMarkerAt(x, y);
  }
}
