export interface MultiBenchmark {
  score: number;
  params?: MultiBenchmarkParams;
}

// custom params for each strategy
export type MultiBenchmarkParams = Record<string, number>;
