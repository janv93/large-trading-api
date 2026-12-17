import { StrategyParams } from '@shared';

export interface LiveWorkerLifecycleOptions {
  strategyInstance: any;
  backtesterInstance: any;
  strategyParams: StrategyParams;
  commission: number;
}

export interface LiveLatestPrice {
  price: number;
  time: number;
}
