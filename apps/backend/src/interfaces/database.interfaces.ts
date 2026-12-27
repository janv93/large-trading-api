import { ExchangeSymbol, Timeframe } from '@shared';
import { Binary } from 'mongodb';

export interface DatabaseMaintenanceState {
  lastOutdatedBarRemoval: Date;
  hadStockSplitCleanup?: boolean;
}

export interface BarBlock extends ExchangeSymbol {
  timeframe: Timeframe;
  firstOpenTime: number;
  lastOpenTime: number;
  openTimes: Binary;
  openPrices: Binary;
  highPrices: Binary;
  lowPrices: Binary;
  closePrices: Binary;
  volumes: Binary;
  tradeCounts?: Binary;
}
