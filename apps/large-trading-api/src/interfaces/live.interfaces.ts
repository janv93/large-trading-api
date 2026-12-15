export interface LiveWorkerLifecycleOptions {
  strategyInstance: any;
  backtesterInstance: any;
  strategyConfig: any;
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
