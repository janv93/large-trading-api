import { Bar, LinearFunction, RsiAverages, RsiDivergenceData, TrendLine, TrendLinePosition } from '@shared';
import { DetectedRsiDivergence, RsiDivergenceStrengths, TrendLineStepState } from '@interfaces';
import { calcStandardDeviation } from '@utils';
import TrendLineController from './trend-line';
import { calcCloseChange, calcInitialRsiAverages, calcRsiValue, calcSmoothedRsiAverages } from '../indicators/rsi';

export default class RsiDivergenceController extends TrendLineController {
  public stepRsiDivergence(bars: Bar[], state: TrendLineStepState, minStrength: number): RsiDivergenceData | undefined {
    state.confirmedTrendLines ??= [];
    const i: number = bars.length - 1;
    const bar: Bar = bars[i];
    const currentRsiDivergence: RsiDivergenceData | undefined = bar.indicators?.rsiDivergence;
    const newDivergences: DetectedRsiDivergence[] = [];

    for (const trendLine of state.confirmedTrendLines) {
      this.removeLineWithoutDivergence(bars, state, trendLine);
      if (trendLine.endIndex !== i) continue;
      if (currentRsiDivergence?.originTrendLines.some((line) => this.isSameTrendLine(line, trendLine))) continue;

      const divergence: RsiDivergenceStrengths | undefined = this.calcRsiDivergence(bars, trendLine, minStrength);
      if (divergence) newDivergences.push({ ...divergence, originTrendLine: trendLine });
    }

    if (!newDivergences.length) return undefined;

    const newRsiDivergence: RsiDivergenceData = this.buildRsiDivergenceData(newDivergences);
    const rsiDivergence: RsiDivergenceData = this.mergeRsiDivergenceData(currentRsiDivergence, newRsiDivergence);
    bar.indicators = { ...bar.indicators, rsiDivergence };
    return newRsiDivergence;
  }

  private removeLineWithoutDivergence(bars: Bar[], state: TrendLineStepState, trendLine: TrendLine): void {
    const previousIndex: number = bars.length - 2;
    const previousRsiDivergence: RsiDivergenceData | undefined = bars[previousIndex]?.indicators?.rsiDivergence;

    if (
      trendLine.endIndex === previousIndex &&
      !previousRsiDivergence?.originTrendLines.some((line) => this.isSameTrendLine(line, trendLine))
    ) {
      state.confirmedTrendLines = state.confirmedTrendLines!.filter((line) => line !== trendLine);
      this.removeTrendLine(bars, trendLine);
    }
  }

  private calcRsiDivergence(bars: Bar[], trendLine: TrendLine, minStrength: number): RsiDivergenceStrengths | undefined {
    const startIndex: number = trendLine.startIndex;
    const endIndex: number = trendLine.endIndex;
    const length: number = trendLine.length;
    const period: number = Math.floor(length / 2);
    const localRsi: number[] = this.calcLocalRsi(bars, startIndex, endIndex, period);
    const startRsi: number = localRsi[0];
    const endRsi: number = localRsi[localRsi.length - 1];
    const closes: number[] = bars.slice(startIndex, endIndex + 1).map((b: Bar) => b.prices.close);
    const startPrice: number = trendLine.function.getY(startIndex);
    const endPrice: number = trendLine.function.getY(endIndex);

    const priceStandardDeviation: number = this.calcChangeStandardDeviation(closes);
    const rsiStandardDeviation: number = this.calcChangeStandardDeviation(localRsi);

    if (priceStandardDeviation === 0 || rsiStandardDeviation === 0) return undefined;

    const sqrtLength: number = Math.sqrt(length);
    const normalizedPriceSlope: number = Math.tanh((endPrice - startPrice) / (priceStandardDeviation * sqrtLength));
    const normalizedRsiSlope: number = Math.tanh((endRsi - startRsi) / (rsiStandardDeviation * sqrtLength));
    const priceGoesUp: boolean = normalizedPriceSlope > 0;
    const rsiGoesUp: boolean = normalizedRsiSlope > 0;
    const isDivergence: boolean = priceGoesUp !== rsiGoesUp;

    if (!isDivergence) return undefined;
    if (Math.abs(normalizedPriceSlope) < minStrength || Math.abs(normalizedRsiSlope) < minStrength) return undefined;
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

  private calcLocalRsi(bars: Bar[], startIndex: number, endIndex: number, period: number): number[] {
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
    const changes: number[] = values.slice(1).map((value: number, i: number) => value - values[i]);
    if (changes.length < 2) return 0;

    return calcStandardDeviation(changes);
  }
}
