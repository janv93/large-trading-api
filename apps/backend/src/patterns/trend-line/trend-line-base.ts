import { Bars, LinearFunction, Slope, TrendLine, TrendLinePosition } from '@shared';
import { TrendLinesFromPivotPointsStepState, TrendLineStepState } from '@interfaces';
import { FLOATING_POINT_TOLERANCE } from '@constants';
import Base from '../../base';

export default abstract class TrendLineBase extends Base {
  private readonly BUFFER_PERCENTAGE = 0.2;
  private readonly BREAKTHROUGH_MAX_LENGTH_FACTOR = 1;

  public stepTrendLineBreakthroughs(
    bars: Bars,
    state: TrendLineStepState | TrendLinesFromPivotPointsStepState,
    rightBuffer: boolean,
  ): TrendLine[] {
    state.confirmedTrendLines ??= [];
    const i: number = bars.index;
    const newBreakthroughs: TrendLine[] = [];

    state.confirmedTrendLines = state.confirmedTrendLines.filter((trendLine) => {
      if (trendLine.breakThroughIndex !== undefined) return false;
      if (this.canStillBreakThrough(trendLine, i)) return true;
      this.removeTrendLine(bars, trendLine); // past the max length for a breakthrough, remove it from the chart
      return false;
    });

    for (const trendLine of state.confirmedTrendLines) {
      const buffer: number = rightBuffer ? this.getBufferLength(trendLine) : 0;
      const rangeStart: number = trendLine.endIndex + 1 + buffer;

      if (i < rangeStart) continue;

      if (this.isPriceCrossingTrendLine(bars, trendLine, i)) {
        const brokenTrendLine: TrendLine = { ...trendLine, breakThroughIndex: i };
        const breakthroughs: readonly TrendLine[] = bars.trendLineBreakthroughs.get(i) ?? [];

        if (!breakthroughs.some((line) => this.isSameTrendLine(line, trendLine))) {
          bars.trendLineBreakthroughs.set(i, [...breakthroughs, brokenTrendLine]);
          newBreakthroughs.push(brokenTrendLine);
        }

        this.replaceTrendLine(bars, state, brokenTrendLine);
      }
    }

    return newBreakthroughs;
  }

  protected canStillBreakThrough(trendLine: TrendLine, index: number): boolean {
    return index < trendLine.endIndex + Math.round(trendLine.length * this.BREAKTHROUGH_MAX_LENGTH_FACTOR);
  }

  protected getPrices(bars: Bars, position: TrendLinePosition): Readonly<Float64Array> {
    return position === TrendLinePosition.Below ? bars.lowPrices.getValues() : bars.highPrices.getValues();
  }

  protected calcSlope(prices: Readonly<Float64Array>, startIndex: number, endIndex: number): number {
    return (prices[endIndex] - prices[startIndex]) / (endIndex - startIndex);
  }

  // nearly equal slopes count as equal, so floating-point noise cannot reject a line
  protected isSlopeAtLeastAsExtreme(slope: number, extremeSlope: number, position: TrendLinePosition): boolean {
    const tolerance: number = FLOATING_POINT_TOLERANCE * Math.abs(slope);
    return position === TrendLinePosition.Below ? slope <= extremeSlope + tolerance : slope >= extremeSlope - tolerance;
  }

  protected createTrendLine(bars: Bars, startIndex: number, endIndex: number, position: TrendLinePosition): TrendLine {
    const prices: Readonly<Float64Array> = this.getPrices(bars, position);
    const startPrice: number = prices[startIndex];
    const endPrice: number = prices[endIndex];
    const linearFunction: LinearFunction = new LinearFunction(startIndex, startPrice, endIndex, endPrice);

    return {
      function: linearFunction,
      startIndex,
      endIndex,
      length: endIndex - startIndex,
      slope: linearFunction.m > 0 ? Slope.Ascending : Slope.Descending,
      position,
      againstTrend: this.isTrendLineAgainstTrend(startPrice, endPrice, position),
    };
  }

  protected isTrendLineAccepted(bars: Bars, trendLine: TrendLine, againstTrend: boolean): boolean {
    if (againstTrend && !trendLine.againstTrend) return false;
    return this.isLeftBufferUninterrupted(bars, trendLine);
  }

  // a price within floating-point noise of the line touches it rather than crossing it
  // does not account for gap cases. if breakthrough occurred during gap, it still sets it in the current bar
  protected isPriceCrossingTrendLine(bars: Bars, trendLine: TrendLine, index: number): boolean {
    const linePrice: number = trendLine.function.getY(index);
    const tolerance: number = FLOATING_POINT_TOLERANCE * Math.abs(linePrice);
    return trendLine.position === TrendLinePosition.Above
      ? bars.highPrices.at(index) > linePrice + tolerance
      : bars.lowPrices.at(index) < linePrice - tolerance;
  }

  protected confirmTrendLine(bars: Bars, state: TrendLineStepState | TrendLinesFromPivotPointsStepState, trendLine: TrendLine): void {
    if (this.hasConfirmedTrendLine(state, trendLine)) return;
    const trendLines: readonly TrendLine[] = bars.trendLines.get(trendLine.startIndex) ?? [];
    bars.trendLines.set(trendLine.startIndex, [...trendLines, trendLine]);
    state.confirmedTrendLines!.push(trendLine);
  }

  protected isRightBufferCleared(bars: Bars, trendLine: TrendLine, lastIndex: number): boolean {
    const bufferEnd: number = trendLine.endIndex + this.getBufferLength(trendLine);

    for (let i = trendLine.endIndex + 1; i <= Math.min(lastIndex, bufferEnd); i++) {
      if (this.isPriceCrossingTrendLine(bars, trendLine, i)) return false;
    }

    return true;
  }

  protected isRightBufferCompleted(bars: Bars, trendLine: TrendLine): boolean {
    const bufferEnd: number = trendLine.endIndex + this.getBufferLength(trendLine);
    return bars.index - 1 >= bufferEnd;
  }

  protected removeTrendLine(bars: Bars, trendLine: TrendLine): void {
    const trendLines: readonly TrendLine[] = bars.trendLines.get(trendLine.startIndex) ?? [];
    bars.trendLines.set(
      trendLine.startIndex,
      trendLines.filter((line) => !this.isSameTrendLine(line, trendLine)),
    );
  }

  protected updatePendingTrendLines(bars: Bars, state: TrendLineStepState | TrendLinesFromPivotPointsStepState, lastIndex: number): void {
    if (!state.pendingTrendLines?.length) return;

    state.pendingTrendLines = state.pendingTrendLines.filter((trendLine) => {
      if (!this.isRightBufferCleared(bars, trendLine, lastIndex)) return false;
      if (!this.isRightBufferCompleted(bars, trendLine)) return true;

      this.confirmTrendLine(bars, state, trendLine);
      return false;
    });
  }

  protected isSameTrendLine(a: TrendLine, b: TrendLine): boolean {
    return this.isSameCurrentBarTrendLine(a, b) && a.endIndex === b.endIndex;
  }

  protected getBufferLength(trendLine: TrendLine): number {
    return Math.round(trendLine.length * this.BUFFER_PERCENTAGE);
  }

  private replaceTrendLine(bars: Bars, state: TrendLineStepState | TrendLinesFromPivotPointsStepState, trendLine: TrendLine): void {
    const getCurrentTrendLine = (line: TrendLine): TrendLine => (this.isSameTrendLine(line, trendLine) ? trendLine : line);
    bars.trendLines.set(trendLine.startIndex, bars.trendLines.get(trendLine.startIndex)!.map(getCurrentTrendLine));
    state.confirmedTrendLines = state.confirmedTrendLines!.map(getCurrentTrendLine);
  }

  private hasConfirmedTrendLine(state: TrendLineStepState | TrendLinesFromPivotPointsStepState, trendLine: TrendLine): boolean {
    return state.confirmedTrendLines!.some((line) => this.isSameTrendLine(line, trendLine));
  }

  private isSameCurrentBarTrendLine(a: TrendLine, b: TrendLine): boolean {
    return a.startIndex === b.startIndex && a.position === b.position;
  }

  private isLeftBufferUninterrupted(bars: Bars, trendLine: TrendLine): boolean {
    const buffer: number = this.getBufferLength(trendLine);
    if (trendLine.startIndex < buffer) return false;

    for (let i = trendLine.startIndex - buffer; i < trendLine.startIndex; i++) {
      if (this.isPriceCrossingTrendLine(bars, trendLine, i)) return false;
    }

    return true;
  }

  private isTrendLineAgainstTrend(startPrice: number, endPrice: number, position: TrendLinePosition): boolean {
    return position === TrendLinePosition.Below ? endPrice > startPrice : endPrice < startPrice;
  }
}
