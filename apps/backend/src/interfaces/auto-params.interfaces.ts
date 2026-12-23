import { StrategyParams } from '@shared';

export interface AutoParamsBenchmark {
  score: number;
  params: StrategyParams;
}

export interface AutoParamsTickerMetrics {
  sqrtProfit: number;
  sharpe: number;
  signalCount: number;
}
