import { Bars, PivotPoint, PivotPointSide, TrendLine, TrendLinePosition } from '@shared';
import { TrendLinesFromPivotPointsStepState } from '@interfaces';
import TrendLineBase from './trend-line-base';

export default class PivotTrendLineController extends TrendLineBase {
  public stepTrendLines(
    bars: Bars,
    state: TrendLinesFromPivotPointsStepState,
    space: number,
    minLength: number,
    maxLength: number,
    againstTrend: boolean,
    rightBuffer: boolean,
  ): void {
    state.candidateTrendLines ??= [];
    state.confirmedTrendLines ??= [];
    state.pendingTrendLines ??= [];

    const i: number = bars.index - 1 - space;
    // a repeated tick brings no new completed bar, and processing the same bar again would recreate lines broken in the meantime
    if (i < 0 || i === state.lastProcessedIndex) return;

    state.lastProcessedIndex = i;
    const lastCompletedIndex: number = bars.index - 1;
    const pivotPoint: PivotPoint | undefined = bars.pivotPoints.get(i);

    this.updatePendingTrendLines(bars, state, lastCompletedIndex);
    state.candidateTrendLines = state.candidateTrendLines.filter((candidate) => i - candidate.startIndex <= maxLength);

    for (const candidate of state.candidateTrendLines) {
      const position: TrendLinePosition = candidate.side === PivotPointSide.High ? TrendLinePosition.Above : TrendLinePosition.Below;
      const slope: number = this.calcSlope(this.getPrices(bars, position), candidate.startIndex, i);
      if (!this.isSlopeAtLeastAsExtreme(slope, candidate.extremeSlope, position)) continue;

      candidate.extremeSlope = slope;
      if (i - candidate.startIndex < minLength || pivotPoint?.side !== candidate.side) continue;

      const trendLine: TrendLine = this.createTrendLine(bars, candidate.startIndex, i, position);
      if (this.isTrendLineAccepted(bars, trendLine, againstTrend)) this.addTrendLine(bars, state, trendLine, rightBuffer);
    }

    if (pivotPoint) {
      const extremeSlope: number = pivotPoint.side === PivotPointSide.High ? -Infinity : Infinity;
      state.candidateTrendLines.push({ startIndex: i, side: pivotPoint.side, extremeSlope });
    }
  }

  private addTrendLine(bars: Bars, state: TrendLinesFromPivotPointsStepState, trendLine: TrendLine, rightBuffer: boolean): void {
    const hasRightBuffer: boolean = rightBuffer && this.getBufferLength(trendLine) > 0;
    if (hasRightBuffer && !this.isRightBufferCleared(bars, trendLine, bars.index - 1)) return;

    if (!hasRightBuffer || this.isRightBufferCompleted(bars, trendLine)) {
      this.confirmTrendLine(bars, state, trendLine);
    } else {
      state.pendingTrendLines!.push(trendLine);
    }
  }
}
