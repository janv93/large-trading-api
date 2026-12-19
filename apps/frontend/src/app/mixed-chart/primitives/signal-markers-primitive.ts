import { IPrimitivePaneView, IPrimitivePaneRenderer, PrimitivePaneViewZOrder, Time } from 'lightweight-charts';
import { ChartRenderedSignalMarker, ChartSignalMarker, ChartSignalMarkerBox } from '@interfaces';
import { getVisibleItems } from '../visible-items';
import { SeriesPrimitive } from './series-primitive';

function haveSameItems(firstSet: Set<string>, secondSet: Set<string>): boolean {
  return firstSet.size === secondSet.size && [...firstSet].every((item: string) => secondSet.has(item));
}

class SignalMarkersPaneRenderer implements IPrimitivePaneRenderer {
  private readonly markerHeight: number = 14;
  private readonly markerGap: number = 3;
  private readonly horizontalPadding: number = 4;
  private readonly cornerRadius: number = 3;
  private readonly fontSize: number = 10;
  private readonly textColor: string = '#1a1a1a';
  private readonly sizeBackgroundColor: string = '#1a1a1a';
  private readonly sizeTintOpacity: number = 0.25;
  private readonly highlightRingColor: string = 'white';
  private readonly highlightRingWidth: number = 2;
  private readonly highlightRingOffset: number = 1.5;

  constructor(
    private readonly markers: ChartRenderedSignalMarker[],
    private readonly fontFamily: string,
    private readonly setDrawnMarkerBoxes: (drawnMarkerBoxes: ChartSignalMarkerBox[]) => void,
  ) {}

  public draw(target: any): void {
    const drawnMarkerBoxes: ChartSignalMarkerBox[] = [];

    target.useMediaCoordinateSpace(({ context }: any) => {
      context.font = `bold ${this.fontSize}px ${this.fontFamily}`;
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';

      for (const renderedMarker of this.markers) {
        const markerBox: ChartSignalMarkerBox = this.getMarkerBox(context, renderedMarker);
        if (renderedMarker.isHighlighted) this.drawHighlightRing(context, markerBox);
        this.drawMarker(context, markerBox);
        drawnMarkerBoxes.push(markerBox);
      }
    });

    this.setDrawnMarkerBoxes(drawnMarkerBoxes);
  }

  private getMarkerBox(context: CanvasRenderingContext2D, renderedMarker: ChartRenderedSignalMarker): ChartSignalMarkerBox {
    const labelWidth: number = Math.max(this.markerHeight, this.getSegmentWidth(context, renderedMarker.marker.label));
    const sizeWidth: number =
      renderedMarker.marker.sizeText === undefined ? 0 : this.getSegmentWidth(context, renderedMarker.marker.sizeText);
    const width: number = labelWidth + sizeWidth;

    return {
      marker: renderedMarker.marker,
      left: Math.round(renderedMarker.x - width / 2),
      top: Math.round(this.getTop(renderedMarker)),
      width,
      height: this.markerHeight,
      labelWidth,
    };
  }

  private drawHighlightRing(context: CanvasRenderingContext2D, markerBox: ChartSignalMarkerBox): void {
    const ringLeft: number = markerBox.left - this.highlightRingOffset;
    const ringTop: number = markerBox.top - this.highlightRingOffset;
    const ringWidth: number = markerBox.width + 2 * this.highlightRingOffset;
    const ringHeight: number = markerBox.height + 2 * this.highlightRingOffset;
    context.beginPath();
    context.roundRect(ringLeft, ringTop, ringWidth, ringHeight, this.cornerRadius + this.highlightRingOffset);
    context.lineWidth = this.highlightRingWidth;
    context.strokeStyle = this.highlightRingColor;
    context.stroke();
  }

  private drawMarker(context: CanvasRenderingContext2D, markerBox: ChartSignalMarkerBox): void {
    if (markerBox.marker.sizeText === undefined) {
      this.fillSegment(context, markerBox.left, markerBox.top, markerBox.width, this.cornerRadius, markerBox.marker.color);
    } else {
      this.drawSizeSegment(context, markerBox, markerBox.marker.sizeText);
      const labelRadii: number[] = [this.cornerRadius, 0, 0, this.cornerRadius];
      this.fillSegment(context, markerBox.left, markerBox.top, markerBox.labelWidth, labelRadii, markerBox.marker.color);
    }

    this.drawSegmentText(context, markerBox.marker.label, markerBox.left, markerBox.top, markerBox.labelWidth, this.textColor);
  }

  private drawSizeSegment(context: CanvasRenderingContext2D, markerBox: ChartSignalMarkerBox, sizeText: string): void {
    const sizeLeft: number = markerBox.left + markerBox.labelWidth;
    const sizeWidth: number = markerBox.width - markerBox.labelWidth;
    this.fillSegment(context, markerBox.left, markerBox.top, markerBox.width, this.cornerRadius, this.sizeBackgroundColor);
    context.globalAlpha = this.sizeTintOpacity;
    this.fillSegment(context, markerBox.left, markerBox.top, markerBox.width, this.cornerRadius, markerBox.marker.color);
    context.globalAlpha = 1;
    this.drawSegmentText(context, sizeText, sizeLeft, markerBox.top, sizeWidth, markerBox.marker.color);
  }

  private fillSegment(
    context: CanvasRenderingContext2D,
    left: number,
    top: number,
    width: number,
    radii: number | number[],
    color: string,
  ): void {
    context.beginPath();
    context.roundRect(left, top, width, this.markerHeight, radii);
    context.fillStyle = color;
    context.fill();
  }

  private drawSegmentText(context: CanvasRenderingContext2D, text: string, left: number, top: number, width: number, color: string): void {
    const textMetrics: TextMetrics = context.measureText(text);
    context.fillStyle = color;
    context.fillText(text, left + width / 2, top + (this.markerHeight + textMetrics.actualBoundingBoxAscent) / 2);
  }

  private getSegmentWidth(context: CanvasRenderingContext2D, text: string): number {
    return Math.ceil(context.measureText(text).width) + 2 * this.horizontalPadding;
  }

  private getTop(renderedMarker: ChartRenderedSignalMarker): number {
    const stackOffset: number = this.markerGap + renderedMarker.marker.stackIndex * (this.markerHeight + this.markerGap);

    return renderedMarker.marker.isBelowBar
      ? renderedMarker.barEdgeY + stackOffset
      : renderedMarker.barEdgeY - stackOffset - this.markerHeight;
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
