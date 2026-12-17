import { MarketStructureStats } from '@shared';

export interface MarketStructureState {
  lastCompletedIndex?: number;
  highIndex?: number;
  lowIndex?: number;
  pivotTrend?: MarketStructureStats;
  trend?: MarketStructureStats;
  reversalIndex?: number;
}
