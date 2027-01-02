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
    state.confirmedTrendLines ??= [];
    state.pendingTrendLines ??= [];

    const i: number = bars.index;

    if (state.currentBarIndex !== i) {
      state.currentBarIndex = i;
      state.currentBarLowestPrice = Infinity;
      state.currentBarHighestPrice = -Infinity;
    }

    this.updatePendingTrendLines(bars, state, i);
    this.removeCrossedCurrentBarTrendLines(bars, state);

    for (const position of this.getPositionsWithNewExtremePrice(bars, state)) {
      for (const startIndex of this.getUninterruptedStartIndices(bars, position, minLength, maxLength)) {
        const trendLine: TrendLine = this.createTrendLine(bars, startIndex, i, position);
        if (this.isTrendLineAccepted(bars, trendLine, againstTrend)) this.addTrendLine(bars, state, trendLine, rightBuffer);
      }
    }

    this.updateCurrentBarExtremePrices(bars, state);
  }

  // a later live tick can cross a line that an earlier tick of the same bar created
  private removeCrossedCurrentBarTrendLines(bars: Bars, state: TrendLineStepState): void {
    state.pendingTrendLines = state.pendingTrendLines!.filter((trendLine) => !this.isCrossedCurrentBarTrendLine(bars, trendLine));

    state.confirmedTrendLines = state.confirmedTrendLines!.filter((trendLine) => {
      if (!this.isCrossedCurrentBarTrendLine(bars, trendLine)) return true;
      this.removeTrendLine(bars, trendLine);
      return false;
    });
  }

  private isCrossedCurrentBarTrendLine(bars: Bars, trendLine: TrendLine): boolean {
    return trendLine.endIndex === bars.index && this.isPriceCrossingTrendLine(bars, trendLine, bars.index);
  }

  private getPositionsWithNewExtremePrice(bars: Bars, state: TrendLineStepState): TrendLinePosition[] {
    const positions: TrendLinePosition[] = [];
    if (bars.lowPrices.at(bars.index) < state.currentBarLowestPrice!) positions.push(TrendLinePosition.Below);
    if (bars.highPrices.at(bars.index) > state.currentBarHighestPrice!) positions.push(TrendLinePosition.Above);
    return positions;
  }

  private updateCurrentBarExtremePrices(bars: Bars, state: TrendLineStepState): void {
    state.currentBarLowestPrice = Math.min(state.currentBarLowestPrice!, bars.lowPrices.at(bars.index));
    state.currentBarHighestPrice = Math.max(state.currentBarHighestPrice!, bars.highPrices.at(bars.index));
  }

  private getUninterruptedStartIndices(bars: Bars, position: TrendLinePosition, minLength: number, maxLength: number): number[] {
    const i: number = bars.index;
    const prices: Readonly<Float64Array> = this.getPrices(bars, position);
    const isBelow: boolean = position === TrendLinePosition.Below;
    const oppositePosition: TrendLinePosition = isBelow ? TrendLinePosition.Above : TrendLinePosition.Below;
    const startIndices: number[] = [];
    let extremeSlope: number = isBelow ? -Infinity : Infinity;

    for (let startIndex = i - 1; startIndex >= Math.max(0, i - maxLength); startIndex--) {
      const slope: number = this.calcSlope(prices, startIndex, i);
      if (!this.isSlopeAtLeastAsExtreme(slope, extremeSlope, oppositePosition)) continue;

      extremeSlope = slope;
      if (i - startIndex >= minLength) startIndices.push(startIndex);
    }

    return startIndices;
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
