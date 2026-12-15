import { MarketStructureStats } from '@shared';

export interface MarketStructureState {
  lastClosedIndex?: number;
  highIndex?: number;
  lowIndex?: number;
  pivotTrend?: MarketStructureStats;
  trend?: MarketStructureStats;
  reversalIndex?: number;
}
