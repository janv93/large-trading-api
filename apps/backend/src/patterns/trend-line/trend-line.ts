import { Bars, TrendLine, TrendLinePosition } from '@shared';
import { TrendLineStepState } from '@interfaces';
import TrendLineBase from './trend-line-base';

export default class TrendLineController extends TrendLineBase {
  public stepTrendLines(
    bars: Bars,
    state: TrendLineStepState,
    minLength: number,
    maxLength: number,
    againstTrend: boolean,
    rightBuffer: boolean,
  ): void {
    state.minSlopesBelow ??= [];
    state.maxSlopesAbove ??= [];
    state.confirmedTrendLines ??= [];
    state.pendingTrendLines ??= [];

    const i: number = bars.index;
    state.minSlopesBelow[i] ??= Infinity;
    state.maxSlopesAbove[i] ??= -Infinity;

    this.updatePendingTrendLines(bars, state, i);
    this.removeCrossedCurrentBarTrendLines(bars, state);

    const lowPrices: Readonly<Float64Array> = this.getPrices(bars, TrendLinePosition.Below);
    const highPrices: Readonly<Float64Array> = this.getPrices(bars, TrendLinePosition.Above);

    for (let startIndex = Math.max(0, i - maxLength); startIndex < i; startIndex++) {
      const isLongEnough: boolean = i - startIndex >= minLength;
      const slopeBelow: number = this.calcSlope(lowPrices, startIndex, i);
      const slopeAbove: number = this.calcSlope(highPrices, startIndex, i);

      if (this.isSlopeAtLeastAsExtreme(slopeBelow, state.minSlopesBelow[startIndex], TrendLinePosition.Below)) {
        state.minSlopesBelow[startIndex] = slopeBelow;
        if (isLongEnough) this.addTrendLineIfAccepted(bars, state, startIndex, TrendLinePosition.Below, againstTrend, rightBuffer);
      }

      if (this.isSlopeAtLeastAsExtreme(slopeAbove, state.maxSlopesAbove[startIndex], TrendLinePosition.Above)) {
        state.maxSlopesAbove[startIndex] = slopeAbove;
        if (isLongEnough) this.addTrendLineIfAccepted(bars, state, startIndex, TrendLinePosition.Above, againstTrend, rightBuffer);
      }
    }
  }

  // a later live tick can cross a line that an earlier tick of the same bar created
  private removeCrossedCurrentBarTrendLines(bars: Bars, state: TrendLineStepState): void {
    const i: number = bars.index;
    const isCrossed = (trendLine: TrendLine): boolean => trendLine.endIndex === i && this.isPriceCrossingTrendLine(bars, trendLine, i);
    state.pendingTrendLines = state.pendingTrendLines!.filter((trendLine) => !isCrossed(trendLine));

    state.confirmedTrendLines = state.confirmedTrendLines!.filter((trendLine) => {
      if (!isCrossed(trendLine)) return true;
      this.removeTrendLine(bars, trendLine);
      return false;
    });
  }

  private addTrendLineIfAccepted(
    bars: Bars,
    state: TrendLineStepState,
    startIndex: number,
    position: TrendLinePosition,
    againstTrend: boolean,
    rightBuffer: boolean,
  ): void {
    const trendLine: TrendLine = this.createTrendLine(bars, startIndex, bars.index, position);
    if (this.isTrendLineAccepted(bars, trendLine, againstTrend)) this.addTrendLine(bars, state, trendLine, rightBuffer);
  }

  private addTrendLine(bars: Bars, state: TrendLineStepState, trendLine: TrendLine, rightBuffer: boolean): void {
    if (rightBuffer && this.getBufferLength(trendLine) > 0) {
      if (!this.hasPendingTrendLine(state, trendLine)) state.pendingTrendLines!.push(trendLine);
    } else {
      this.confirmTrendLine(bars, state, trendLine);
    }
  }

  private hasPendingTrendLine(state: TrendLineStepState, trendLine: TrendLine): boolean {
    return state.pendingTrendLines!.some((line) => this.isSameTrendLine(line, trendLine));
  }
}
