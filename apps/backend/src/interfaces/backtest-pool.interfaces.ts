import { AlpacaFeed, Exchange, StrategyParams, Timeframe } from '@shared';
import { EventEmitter } from 'events';
import { Worker } from 'worker_threads';
import { AutoParamsTickerMetrics } from './auto-params.interfaces';

export enum BacktestPoolResultType {
  Metrics = 'METRICS',
  BarsLine = 'BARS_LINE',
}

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

export interface BacktestPoolBatch {
  tasks: BacktestPoolTask[];
  nextTaskIndex: number;
  workers: Worker[];
  taskIndexByWorker: Map<Worker, number>;
  finishedResults: Map<number, BacktestPoolTaskResult>;
  events: EventEmitter;
  workerFailure: AbortController;
  signal: AbortSignal;
}

export interface BacktestPoolTask {
  tickerIndex: number;
  params: StrategyParams;
  resultType: BacktestPoolResultType;
}

export interface BacktestPoolTaskResult {
  metrics?: AutoParamsTickerMetrics;
  barsLine?: Uint8Array;
}

export interface BacktestPoolWorkerMessage extends BacktestPoolTaskResult {
  steps?: number;
  error?: unknown;
}
