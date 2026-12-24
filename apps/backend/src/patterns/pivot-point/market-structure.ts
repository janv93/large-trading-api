import { Bars, Direction, MarketStructureStats, MarketStructureType, PivotPoint, PivotPointSide } from '@shared';
import { MarketStructureState } from '@interfaces';
import PivotPointController from './pivot-point';

export default class MarketStructureController extends PivotPointController {
  public stepMarketStructure(bars: Bars, state: MarketStructureState, space: number): Direction | undefined {
    const completedIndex: number = bars.index - 1;
    if (completedIndex < 0) return;
    let reversal: Direction | undefined;

    if (state.lastCompletedIndex !== completedIndex) {
      reversal = this.processCompletedBar(bars, state, completedIndex, space);
      state.lastCompletedIndex = completedIndex;
    }

    return reversal ?? this.getReversal(bars, state, bars.index);
  }

  private processCompletedBar(bars: Bars, state: MarketStructureState, index: number, space: number): Direction | undefined {
    const reversal: Direction | undefined = this.getReversal(bars, state, index);

    if (reversal) {
      state.trend = { direction: reversal, streak: 1 };
      state.reversalIndex = index;
    }

    const previousTrend: MarketStructureStats | undefined = state.trend;
    this.processPivot(bars, state, index - space, space);
    const confirmedReversal: boolean = !!previousTrend && state.trend?.direction !== previousTrend.direction;
    const chartTrend: MarketStructureStats | undefined = confirmedReversal ? previousTrend : state.trend;

    if (chartTrend) bars.marketStructures.set(index, { ...chartTrend });
    if (confirmedReversal) return state.trend!.direction;
  }

  private processPivot(bars: Bars, state: MarketStructureState, index: number, space: number): void {
    const pivot: PivotPoint | null = this.getPivotPoint(bars, index, space);
    if (!pivot) return;
    const previousIndex: number | undefined = pivot.side === PivotPointSide.High ? state.highIndex : state.lowIndex;
    if (previousIndex === Math.max(state.highIndex ?? -1, state.lowIndex ?? -1)) return;

    if (pivot.side === PivotPointSide.High) {
      state.highIndex = index;
    } else {
      state.lowIndex = index;
    }

    bars.pivotPoints.set(index, pivot);
    if (previousIndex === undefined) return;

    const difference: number = this.getPrice(bars, index, pivot.side) - this.getPrice(bars, previousIndex, pivot.side);

    if (difference === 0) {
      state.pivotTrend = undefined;

      if (state.trend && index >= (state.reversalIndex ?? -1)) {
        state.trend = { ...state.trend, streak: 0 };
      }

      return;
    }

    const direction: Direction = difference > 0 ? Direction.Up : Direction.Down;
    state.pivotTrend = { direction, streak: direction === state.pivotTrend?.direction ? state.pivotTrend.streak + 1 : 1 };

    if (index >= (state.reversalIndex ?? -1) && state.trend?.direction !== direction) {
      state.pivotTrend.streak = 1;
    }

    pivot.marketStructure = this.getLabel(pivot.side, direction);
    if (index >= (state.reversalIndex ?? -1)) state.trend = state.pivotTrend;
  }

  private getReversal(bars: Bars, state: MarketStructureState, index: number): Direction | undefined {
    if (!state.trend) return;

    if (state.trend.direction === Direction.Up) {
      if (state.lowIndex !== undefined && bars.lowPrices.at(index) < bars.lowPrices.at(state.lowIndex)) return Direction.Down;
    } else if (state.highIndex !== undefined && bars.highPrices.at(index) > bars.highPrices.at(state.highIndex)) {
      return Direction.Up;
    }
  }

  private getPrice(bars: Bars, index: number, side: PivotPointSide): number {
    return side === PivotPointSide.High ? bars.highPrices.at(index) : bars.lowPrices.at(index);
  }

  private getLabel(side: PivotPointSide, direction: Direction): MarketStructureType {
    if (side === PivotPointSide.High) return direction === Direction.Up ? MarketStructureType.HH : MarketStructureType.LH;
    return direction === Direction.Up ? MarketStructureType.HL : MarketStructureType.LL;
  }
}
