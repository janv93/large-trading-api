export interface AutoParamsParamRange {
  key: string;
  values: number[];
}

export interface AutoParamsWorkerResult {
  result: MultiBenchmark;
  peakMemory: number;
}

export interface MultiBenchmark {
  score: number;
  params: MultiBenchmarkParams;
}

// custom params for each strategy
export type MultiBenchmarkParams = Record<string, number>;
