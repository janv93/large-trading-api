import { StrategyParams } from '@shared';
import { EventEmitter } from 'events';
import { Worker } from 'worker_threads';
import { AutoParamsTickerMetrics } from './auto-params.interfaces';
import { TickPatterns } from './tick-simulation.interfaces';

export enum BacktestPoolResultType {
  Metrics = 'METRICS',
  Bars = 'BARS',
}

export interface BacktestPoolWorkerData {
  tickers: Uint8Array[];
  strategyModulePath: string;
  commission: number;
  autoParamsIncludeTradingCosts: boolean;
  tickPatterns?: TickPatterns;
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
  encodedBars?: Uint8Array;
}

export interface BacktestPoolWorkerMessage extends BacktestPoolTaskResult {
  steps?: number;
  error?: unknown;
}
