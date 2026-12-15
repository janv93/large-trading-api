export interface AutoParamsParamRange {
  key: string;
  values: number[];
}

export interface AutoParamsWorkerResult {
  result: AutoParamsBenchmark;
  peakMemory: number;
}

export interface AutoParamsBenchmark {
  score: number;
  params: AutoParamsBenchmarkParams;
}

export interface AutoParamsTickerMetrics {
  sqrtProfit: number;
  sharpe: number;
  signalCount: number;
}

// custom params for each strategy
export type AutoParamsBenchmarkParams = Record<string, number>;
