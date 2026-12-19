import { AlpacaFeed, Exchange, StrategyParams, Timeframe } from '@shared';
import { AutoParamsTickerMetrics } from './auto-params.interfaces';

export interface BacktestPoolTicker {
  symbol: string;
  exchange: Exchange;
  feed?: AlpacaFeed;
  timeframe: Timeframe;
  barValues: Float64Array;
}

export interface BacktestPoolWorkerData {
  tickers: BacktestPoolTicker[];
  strategyModulePath: string;
  commission: number;
}

export interface BacktestPoolWorkerSizing {
  workerCount: number;
  heapLimitMb: number;
}

export interface BacktestPoolTask {
  tickerIndex: number;
  params: StrategyParams;
  serializesBars: boolean;
}

export interface BacktestPoolTaskResult {
  metrics?: AutoParamsTickerMetrics;
  barsLine?: Uint8Array;
}

export interface BacktestPoolWorkerMessage extends BacktestPoolTaskResult {
  steps?: number;
  error?: unknown;
}
