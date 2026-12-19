import { StrategyParams } from '@shared';

export interface AutoParamsParamRange {
  key: string;
  values: number[];
}

export interface AutoParamsBenchmark {
  score: number;
  params: StrategyParams;
}

export interface AutoParamsTickerMetrics {
  sqrtProfit: number;
  sharpe: number;
  signalCount: number;
}
