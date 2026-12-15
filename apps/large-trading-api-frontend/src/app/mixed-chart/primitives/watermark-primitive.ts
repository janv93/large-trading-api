import {
  ISeriesPrimitive,
  IPrimitivePaneView,
  IPrimitivePaneRenderer,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';

class WatermarkPaneRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly symbol: string,
    private readonly image: HTMLImageElement | null,
    private readonly isMulti: boolean,
  ) {}

  public draw(target: any): void {
    target.useBitmapCoordinateSpace(({ context, bitmapSize, verticalPixelRatio }: any) => {
      const centerX: number = bitmapSize.width / 2;
      const top: number = 20 * verticalPixelRatio;
      const fontSize: number = this.isMulti ? 110 : 200;

      context.save();
      context.globalAlpha = 0.3;
      context.fillStyle = 'white';
      context.font = `bold ${fontSize}px sans-serif`;
      context.textAlign = 'left';
      context.textBaseline = 'alphabetic';

      if (this.image && !this.isMulti) {
        const imageSize: number = fontSize * 0.8;
        const gap: number = fontSize * 0.2;
        const metrics: TextMetrics = context.measureText(this.symbol);
        const imageX: number = centerX - (imageSize + gap + metrics.width) / 2;
        context.drawImage(this.image, imageX, top, imageSize, imageSize);
        context.fillText(this.symbol, imageX + imageSize + gap, top + metrics.actualBoundingBoxAscent);
      } else {
        context.textAlign = 'center';
        const metrics: TextMetrics = context.measureText(this.symbol);
        context.fillText(this.symbol, centerX, top + metrics.actualBoundingBoxAscent);
      }

      context.restore();
    });
  }
}

class WatermarkPaneView implements IPrimitivePaneView {
  private paneRenderer = new WatermarkPaneRenderer('', null, false);

  public update(symbol: string, image: HTMLImageElement | null, isMulti: boolean): void {
    this.paneRenderer = new WatermarkPaneRenderer(symbol, image, isMulti);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  public renderer(): IPrimitivePaneRenderer {
    return this.paneRenderer;
  }
}

export class WatermarkPrimitive implements ISeriesPrimitive<Time> {
  private requestUpdate: (() => void) | null = null;
  private paneView = new WatermarkPaneView();
  private image: HTMLImageElement | null = null;

  constructor(
    private readonly symbol: string,
    exchange: string,
    private readonly isMulti: boolean,
  ) {
    if (!isMulti) this.loadExchangeImage(exchange);
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this.requestUpdate = null;
  }

  public updateAllViews(): void {
    this.paneView.update(this.symbol, this.image, this.isMulti);
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  private loadExchangeImage(exchange: string): void {
    const image = new Image();

    image.onload = () => {
      this.image = image;
      this.requestUpdate?.();
    };

    image.src = `assets/images/${exchange.toLowerCase()}.png`;
  }
}
