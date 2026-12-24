import { Bars, PivotPoint, PivotPointSide } from '@shared';
import Base from '../../base';

export default class PivotPointController extends Base {
  public stepPivotPoints(bars: Bars, space: number): void {
    const pivotIndex: number = bars.index - 1 - space;
    if (pivotIndex < 0) return;

    const pivotPoint: PivotPoint | null = this.getPivotPoint(bars, pivotIndex, space);
    if (pivotPoint) bars.pivotPoints.set(pivotIndex, pivotPoint);
  }

  protected getPivotPoint(bars: Bars, pivotIndex: number, space: number): PivotPoint | null {
    const startIndex: number = pivotIndex - space;
    const endIndex: number = pivotIndex + space;
    if (startIndex < 0 || endIndex > bars.index) return null;

    const pivotHigh: number = bars.highPrices.at(pivotIndex);
    const pivotLow: number = bars.lowPrices.at(pivotIndex);
    const isHigh: boolean = bars.highPrices.slice(startIndex, endIndex + 1).every((high) => high <= pivotHigh);
    const isLow: boolean = bars.lowPrices.slice(startIndex, endIndex + 1).every((low) => low >= pivotLow);
    const pivotPointSide: PivotPointSide | null = isHigh ? PivotPointSide.High : isLow ? PivotPointSide.Low : null;

    if (pivotPointSide) {
      return { space, side: pivotPointSide };
    }

    return null;
  }
}
