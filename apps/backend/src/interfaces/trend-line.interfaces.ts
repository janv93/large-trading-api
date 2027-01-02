import { PivotPointSide, TrendLine } from '@shared';

export interface TrendLineStepState {
  currentBarIndex?: number;
  currentBarLowestPrice?: number;
  currentBarHighestPrice?: number;
  confirmedTrendLines?: TrendLine[];
  pendingTrendLines?: TrendLine[];
}

export interface TrendLinesFromPivotPointsStepState {
  candidateTrendLines?: TrendLinesFromPivotPointsStartEntry[];
  confirmedTrendLines?: TrendLine[];
  pendingTrendLines?: TrendLine[];
  lastProcessedIndex?: number;
}

export interface TrendLinesFromPivotPointsStartEntry {
  startIndex: number;
  side: PivotPointSide;
  extremeSlope: number;
}
