export interface LiveWorkerLifecycleOptions {
  strategyInstance: any;
  backtesterInstance: any;
  strategyConfig: any;
  timeframeMs: number;
  commission: number;
}

export interface LiveStrategyState {
  barDone?: boolean;
  [key: string]: any;
}

export interface LiveLatestPrice {
  price: number;
  time: number;
}
