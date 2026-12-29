import { ExchangeSymbol, Timeframe } from '@shared';
import { Binary } from 'mongodb';
import { TimeRange } from './time-range.interfaces';

export interface DatabaseMaintenanceState {
  hadStockSplitCleanup?: boolean;
}

export interface BarBlock extends BarBlockRange, ExchangeSymbol {
  timeframe: Timeframe;
  openTimes: Binary;
  openPrices: Binary;
  highPrices: Binary;
  lowPrices: Binary;
  closePrices: Binary;
  volumes: Binary;
  tradeCounts?: Binary;
}

export interface BarBlockRange extends TimeRange {
  barCount: number;
  lastOpenTime?: number;
}
