import { StrategyParams } from '@shared';

export interface LiveWorkerLifecycleOptions {
  strategyInstance: any;
  backtesterInstance: any;
  strategyParams: StrategyParams;
  commission: number;
}

export interface LivePriceTick {
  price: number;
  time: number;
}

export interface LiveFundingTimeRange {
  startTime: number;
  endTime: number;
}
