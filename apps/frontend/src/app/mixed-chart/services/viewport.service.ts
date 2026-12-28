import { NumberColumn } from '@shared';
import { AutoscaleInfo, IChartApi, IRange, Logical, PriceRange } from 'lightweight-charts';
import { ChartTimeAxisDragStart } from '@interfaces';
import { BarWindow } from '../bar-window';

export class ViewportService {
  public barWindow = new BarWindow(0, 0, 1);
  private barCount: number = 0;
  private pendingBarRange: IRange<number> | undefined;
  private isUpdateQueued: boolean = false;
  private isDragging: boolean = false;
  private hasUserInput: boolean = false;
  private timeAxisDragStart: ChartTimeAxisDragStart | undefined;
  private glideTimer: number | undefined;
  private readonly abortController = new AbortController();
  private readonly MAX_BARS_PER_POINT = 512;
  private readonly MIN_BAR_SPACING = 0.001;
  private readonly DEFAULT_BAR_SPACING = 6;
  private readonly MARGIN_IN_PAGE_WIDTHS = 1.5;
  private readonly MIN_MARGIN_IN_PAGE_WIDTHS = 1;
  private readonly GLIDE_CHECK_INTERVAL_MS = 50;

  constructor(
    private readonly chart: IChartApi,
    private readonly container: HTMLElement,
    private readonly drawBarWindow: () => void,
  ) {
    const signal: AbortSignal = this.abortController.signal;
    container.addEventListener('pointerdown', (event: PointerEvent) => this.startDragging(event), { signal });
    container.addEventListener('wheel', () => (this.hasUserInput = true), { signal, passive: true });
    container.addEventListener('dblclick', (event: MouseEvent) => this.resetTimeAxis(event), { signal });
    window.addEventListener('pointermove', (event: PointerEvent) => this.dragTimeAxis(event), { signal });
    window.addEventListener('pointerup', () => this.stopDragging(), { signal });
    window.addEventListener('pointercancel', () => this.stopDragging(), { signal });
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => this.queueUpdate());
    chart.timeScale().subscribeSizeChange(() => this.keepAllBarsVisible());
  }

  public destroy(): void {
    window.clearTimeout(this.glideTimer);
    this.abortController.abort();
  }

  public showAllBars(barCount: number): void {
    this.barCount = barCount;
    this.setVisibleBarRange({ from: 0, to: barCount - 1 });
  }

  public setBarCount(barCount: number): void {
    const { firstBarIndex, endBarIndex, barsPerPoint } = this.barWindow;
    const isShowingNewestBar: boolean = endBarIndex === this.barCount;
    this.barCount = barCount;
    if (isShowingNewestBar) this.barWindow = new BarWindow(firstBarIndex, barCount, barsPerPoint);
    this.drawBarWindow();
  }

  public getVisibleBarRange(): IRange<number> | undefined {
    const pointRange: IRange<number> | null = this.chart.timeScale().getVisibleLogicalRange();
    return pointRange ? this.barWindow.getBarRange(pointRange) : undefined;
  }

  public setVisibleBarRange(barRange: IRange<number>): void {
    const barSpacing: number = this.getWidth() / (barRange.to - barRange.from + 1);
    const barsPerPoint: number = this.getBarsPerPoint(barSpacing);
    const marginBarCount: number = (window.innerWidth * this.MARGIN_IN_PAGE_WIDTHS) / barSpacing;
    const firstPointIndex: number = Math.floor(Math.max(0, barRange.from - marginBarCount) / barsPerPoint);
    const endPointIndex: number = Math.ceil(Math.max(1, barRange.to + marginBarCount) / barsPerPoint);

    this.barWindow = new BarWindow(
      Math.min(firstPointIndex * barsPerPoint, Math.floor((this.barCount - 1) / barsPerPoint) * barsPerPoint),
      Math.min(endPointIndex * barsPerPoint, this.barCount),
      barsPerPoint,
    );

    this.pendingBarRange = barRange;
    this.drawBarWindow();
    this.chart.timeScale().applyOptions({ minBarSpacing: this.MIN_BAR_SPACING * barsPerPoint });
    this.chart.timeScale().setVisibleLogicalRange(this.barWindow.getPointRange(barRange));

    requestAnimationFrame(() => {
      if (this.pendingBarRange === barRange) this.pendingBarRange = undefined;
    });
  }

  public getAutoscaleInfo(column: NumberColumn, getPointsAutoscaleInfo: () => AutoscaleInfo | null): AutoscaleInfo | null {
    if (this.barWindow.barsPerPoint === 1) return getPointsAutoscaleInfo();
    const barRange: IRange<number> | undefined = this.getVisibleBarRange();
    return barRange ? { priceRange: this.getPriceRange(column.getValues(), barRange) } : null;
  }

  public getCoordinateConverter(): (barIndex: number) => number {
    const firstPointX: number = this.chart.timeScale().logicalToCoordinate(0 as Logical) ?? 0;
    const pointSpacing: number = this.chart.timeScale().options().barSpacing;
    return (barIndex: number) => firstPointX + this.barWindow.getPointPosition(barIndex) * pointSpacing;
  }

  public getBarIndexAt(x: number): number {
    const firstPointX: number = this.chart.timeScale().logicalToCoordinate(0 as Logical) ?? 0;
    const pointPosition: number = (x - firstPointX) / this.chart.timeScale().options().barSpacing;
    return Math.ceil(Number((this.barWindow.getBarIndex(pointPosition + 0.5) - 1).toFixed(6)));
  }

  private getPriceRange(values: Readonly<Float64Array>, barRange: IRange<number>): PriceRange | null {
    const startIndex: number = Math.max(0, Math.floor(barRange.from));
    const endIndex: number = Math.min(values.length, Math.ceil(barRange.to) + 1);
    let minValue: number = Infinity;
    let maxValue: number = -Infinity;

    for (let i = startIndex; i < endIndex; i++) {
      if (values[i] < minValue) minValue = values[i];
      if (values[i] > maxValue) maxValue = values[i];
    }

    return minValue <= maxValue ? { minValue, maxValue } : null;
  }

  private keepAllBarsVisible(): void {
    if (!this.hasUserInput) this.showAllBars(this.barCount);
  }

  private queueUpdate(): void {
    if (this.isUpdateQueued) return;
    this.isUpdateQueued = true;

    queueMicrotask(() => {
      this.isUpdateQueued = false;
      this.updateBarWindow();
    });
  }

  private updateBarWindow(): void {
    if (this.pendingBarRange || this.isDragging || this.abortController.signal.aborted || !this.getWidth()) return;
    const barRange: IRange<number> | undefined = this.getVisibleBarRange();
    if (barRange && this.needsOtherBarWindow(barRange)) this.setVisibleBarRange(barRange);
  }

  private needsOtherBarWindow(barRange: IRange<number>): boolean {
    const { firstBarIndex, endBarIndex, barsPerPoint } = this.barWindow;
    const barSpacing: number = this.getWidth() / (barRange.to - barRange.from + 1);
    const pointPixels: number = barSpacing * barsPerPoint * window.devicePixelRatio;
    const isTooCoarse: boolean = barsPerPoint > 1 && pointPixels > 1.02;
    const isTooFine: boolean = barsPerPoint < this.MAX_BARS_PER_POINT && pointPixels < 0.49;
    const minMarginBarCount: number = (window.innerWidth * this.MIN_MARGIN_IN_PAGE_WIDTHS) / barSpacing;
    const isNearStart: boolean = firstBarIndex > 0 && barRange.from - minMarginBarCount < firstBarIndex;
    const isNearEnd: boolean = endBarIndex < this.barCount && barRange.to + minMarginBarCount > endBarIndex;
    return isTooCoarse || isTooFine || isNearStart || isNearEnd;
  }

  private getBarsPerPoint(barSpacing: number): number {
    const barsPerPixel: number = 1 / (barSpacing * window.devicePixelRatio);
    return Math.min(this.MAX_BARS_PER_POINT, Math.max(1, 2 ** Math.floor(Math.log2(barsPerPixel))));
  }

  private getWidth(): number {
    return this.chart.timeScale().width() || this.container.clientWidth;
  }

  private startDragging(event: PointerEvent): void {
    window.clearTimeout(this.glideTimer);
    this.isDragging = true;
    this.hasUserInput = true;
    const barRange: IRange<number> | undefined = this.getVisibleBarRange();
    if (barRange && this.isOnTimeAxis(event)) this.timeAxisDragStart = { x: this.getTimeAxisX(event), barRange };
  }

  private dragTimeAxis(event: PointerEvent): void {
    if (!this.timeAxisDragStart) return;
    const { x, barRange } = this.timeAxisDragStart;
    const startWidth: number = this.getWidth() - x;
    const width: number = this.getWidth() - this.getTimeAxisX(event);
    if (startWidth <= 0 || width <= 0) return;
    const visibleBarCount: number = ((barRange.to - barRange.from + 1) * startWidth) / width;
    const limitedBarCount: number = Math.min(this.getWidth() / this.MIN_BAR_SPACING, Math.max(2, visibleBarCount));
    this.setVisibleBarRange({ from: barRange.to - limitedBarCount + 1, to: barRange.to });
  }

  private stopDragging(): void {
    if (!this.isDragging) return;
    this.timeAxisDragStart = undefined;
    this.waitForGlideEnd();
  }

  private waitForGlideEnd(): void {
    const lastBarRange: IRange<number> | undefined = this.getVisibleBarRange();

    this.glideTimer = window.setTimeout(() => {
      if (this.getVisibleBarRange()?.from === lastBarRange?.from) {
        this.isDragging = false;
        this.updateBarWindow();
      } else {
        this.waitForGlideEnd();
      }
    }, this.GLIDE_CHECK_INTERVAL_MS);
  }

  private resetTimeAxis(event: MouseEvent): void {
    if (!this.isOnTimeAxis(event)) return;
    const visibleBarCount: number = this.getWidth() / this.DEFAULT_BAR_SPACING;
    this.setVisibleBarRange({ from: this.barCount - visibleBarCount, to: this.barCount - 1 });
  }

  private isOnTimeAxis(event: MouseEvent): boolean {
    const x: number = this.getTimeAxisX(event);
    const timeAxisTop: number = this.container.getBoundingClientRect().bottom - this.chart.timeScale().height();
    return event.clientY > timeAxisTop && x >= 0 && x <= this.getWidth();
  }

  private getTimeAxisX(event: MouseEvent): number {
    return event.clientX - this.container.getBoundingClientRect().left - this.chart.priceScale('left').width();
  }
}
