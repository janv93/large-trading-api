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

// custom params for each strategy
export type AutoParamsBenchmarkParams = Record<string, number>;
