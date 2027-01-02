import { Bars, LinearFunction, RsiDivergenceData, TrendLine, TrendLinePosition } from '@shared';
import { DetectedRsiDivergence, RsiAverages, RsiDivergenceStrengths, TrendLineStepState } from '@interfaces';
import { calcStandardDeviation } from '@utils';
import TrendLineController from './trend-line';
import { calcCloseChange, calcInitialRsiAverages, calcRsiValue, calcSmoothedRsiAverages } from '../indicators/rsi';

export default class RsiDivergenceController extends TrendLineController {
  public stepRsiDivergence(bars: Bars, state: TrendLineStepState, minStrength: number): RsiDivergenceData | undefined {
    state.confirmedTrendLines ??= [];
    this.removeUnneededTrendLines(bars, state);

    const i: number = bars.index;
    const currentRsiDivergence: RsiDivergenceData | undefined = bars.rsiDivergences.get(i);
    const newDivergences: DetectedRsiDivergence[] = [];

    for (const trendLine of state.confirmedTrendLines) {
      if (trendLine.endIndex !== i || this.hasRsiDivergence(bars, trendLine)) continue;

      const divergence: RsiDivergenceStrengths | undefined = this.calcRsiDivergence(bars, trendLine, minStrength);
      if (divergence) newDivergences.push({ ...divergence, originTrendLine: trendLine });
    }

    if (!newDivergences.length) return undefined;

    const newRsiDivergence: RsiDivergenceData = this.buildRsiDivergenceData(newDivergences);
    bars.rsiDivergences.set(i, this.mergeRsiDivergenceData(currentRsiDivergence, newRsiDivergence));
    return newRsiDivergence;
  }

  private removeUnneededTrendLines(bars: Bars, state: TrendLineStepState): void {
    const previousIndex: number = bars.index - 1;

    state.confirmedTrendLines = state.confirmedTrendLines!.filter((trendLine) => {
      if (trendLine.endIndex === previousIndex && !this.hasRsiDivergence(bars, trendLine)) {
        this.removeTrendLine(bars, trendLine);
        return false;
      }

      return this.canStillBreakThrough(trendLine, previousIndex);
    });
  }

  private hasRsiDivergence(bars: Bars, trendLine: TrendLine): boolean {
    const rsiDivergence: RsiDivergenceData | undefined = bars.rsiDivergences.get(trendLine.endIndex);
    return !!rsiDivergence?.originTrendLines.some((line) => this.isSameTrendLine(line, trendLine));
  }

  private calcRsiDivergence(bars: Bars, trendLine: TrendLine, minStrength: number): RsiDivergenceStrengths | undefined {
    const startIndex: number = trendLine.startIndex;
    const endIndex: number = trendLine.endIndex;
    const length: number = trendLine.length;
    const sqrtLength: number = Math.sqrt(length);

    const closes: number[] = bars.closePrices.slice(startIndex, endIndex + 1);
    const startPrice: number = trendLine.function.getY(startIndex);
    const endPrice: number = trendLine.function.getY(endIndex);
    const priceStandardDeviation: number = this.calcChangeStandardDeviation(closes);
    if (priceStandardDeviation === 0) return undefined;

    const normalizedPriceSlope: number = Math.tanh((endPrice - startPrice) / (priceStandardDeviation * sqrtLength));
    if (Math.abs(normalizedPriceSlope) < minStrength) return undefined;

    const period: number = Math.floor(length / 2);
    const localRsi: number[] = this.calcLocalRsi(bars, startIndex, endIndex, period);
    const startRsi: number = localRsi[0];
    const endRsi: number = localRsi[localRsi.length - 1];
    const priceGoesUp: boolean = endPrice > startPrice;
    const rsiGoesUp: boolean = endRsi > startRsi;
    const isDivergence: boolean = priceGoesUp !== rsiGoesUp;
    if (!isDivergence) return undefined;

    const rsiStandardDeviation: number = this.calcChangeStandardDeviation(localRsi);
    if (rsiStandardDeviation === 0) return undefined;

    const normalizedRsiSlope: number = Math.tanh((endRsi - startRsi) / (rsiStandardDeviation * sqrtLength));
    if (Math.abs(normalizedRsiSlope) < minStrength) return undefined;
    if (!this.isRsiLineUninterrupted(localRsi, startIndex, endIndex, rsiGoesUp)) return undefined;

    const strength: number = Math.abs(normalizedPriceSlope - normalizedRsiSlope);
    const isBelow: boolean = trendLine.position === TrendLinePosition.Below;
    const signedStrength: number = isBelow ? strength : -strength;
    const isRegular: boolean = isBelow === rsiGoesUp;
    return isRegular ? { regular: signedStrength } : { hidden: signedStrength };
  }

  private buildRsiDivergenceData(divergences: DetectedRsiDivergence[]): RsiDivergenceData {
    const regular: number = divergences.reduce((sum, divergence) => sum + (divergence.regular ?? 0), 0);
    const hidden: number = divergences.reduce((sum, divergence) => sum + (divergence.hidden ?? 0), 0);

    return this.createRsiDivergenceData(
      regular,
      hidden,
      divergences.map((divergence) => divergence.originTrendLine),
    );
  }

  private mergeRsiDivergenceData(
    currentRsiDivergence: RsiDivergenceData | undefined,
    addedRsiDivergence: RsiDivergenceData,
  ): RsiDivergenceData {
    const regular: number = (currentRsiDivergence?.regular ?? 0) + (addedRsiDivergence.regular ?? 0);
    const hidden: number = (currentRsiDivergence?.hidden ?? 0) + (addedRsiDivergence.hidden ?? 0);
    const originTrendLines: TrendLine[] = [...(currentRsiDivergence?.originTrendLines ?? []), ...addedRsiDivergence.originTrendLines];
    return this.createRsiDivergenceData(regular, hidden, originTrendLines);
  }

  private createRsiDivergenceData(regular: number, hidden: number, originTrendLines: TrendLine[]): RsiDivergenceData {
    const rsiDivergence: RsiDivergenceData = { originTrendLines };

    if (regular !== 0) rsiDivergence.regular = regular;
    if (hidden !== 0) rsiDivergence.hidden = hidden;

    return rsiDivergence;
  }

  private isRsiLineUninterrupted(localRsi: number[], startIndex: number, endIndex: number, rsiGoesUp: boolean): boolean {
    const startRsi: number = localRsi[0];
    const endRsi: number = localRsi[localRsi.length - 1];
    const rsiLine: LinearFunction = new LinearFunction(startIndex, startRsi, endIndex, endRsi);

    for (let i = 1; i < localRsi.length - 1; i++) {
      const rsi: number = localRsi[i];
      const lineValue: number = rsiLine.getY(startIndex + i);
      if (rsiGoesUp && rsi < lineValue) return false;
      if (!rsiGoesUp && rsi > lineValue) return false;
    }

    return true;
  }

  private calcLocalRsi(bars: Bars, startIndex: number, endIndex: number, period: number): number[] {
    const seedStartIndex: number = Math.max(0, startIndex - period);
    let averages: RsiAverages = calcInitialRsiAverages(bars, seedStartIndex + 1, startIndex);
    const rsiValues: number[] = [calcRsiValue(averages)];

    for (let i = startIndex + 1; i <= endIndex; i++) {
      averages = calcSmoothedRsiAverages(averages, calcCloseChange(bars, i), period);
      rsiValues.push(calcRsiValue(averages));
    }

    return rsiValues;
  }

  private calcChangeStandardDeviation(values: number[]): number {
    const changes: number[] = [];

    for (let i = 1; i < values.length; i++) {
      changes.push(values[i] - values[i - 1]);
    }

    if (changes.length < 2) return 0;

    return calcStandardDeviation(changes);
  }
}
