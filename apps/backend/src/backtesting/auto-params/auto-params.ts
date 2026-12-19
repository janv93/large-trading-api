import { Bar, StrategyParamRanges, StrategyParams } from '@shared';
import { AutoParamsParamRange, AutoParamsBenchmark, AutoParamsTickerMetrics } from '@interfaces';
import Base from '../../base';
import BacktestPool from '../backtest-pool/backtest-pool';
import { calcScore, countBars } from '@utils';

export default class AutoParams extends Base {
  private readonly FLOATING_POINT_TOLERANCE = 1e-9;

  /** every combo walks all bars twice, once for the signals and once for the backtest */
  public countSteps(tickers: Bar[][], autoParamsRanges: StrategyParamRanges): number {
    const combos: number = this.countCombinations(this.buildRanges(autoParamsRanges));
    return combos * 2 * countBars(tickers);
  }

  public async getBestParams(backtestPool: BacktestPool, autoParamsRanges: StrategyParamRanges): Promise<StrategyParams> {
    const combinations: StrategyParams[] = [...this.generateCombinations(this.buildRanges(autoParamsRanges))];
    const tickerMetrics: AutoParamsTickerMetrics[][] = await backtestPool.calcTickerMetrics(combinations);

    const benchmarks: AutoParamsBenchmark[] = combinations.map((params: StrategyParams, i: number) => ({
      score: calcScore(tickerMetrics[i]),
      params,
    }));

    const bestBenchmark: AutoParamsBenchmark = benchmarks.reduce((leadingBenchmark: AutoParamsBenchmark, benchmark: AutoParamsBenchmark) =>
      benchmark.score > leadingBenchmark.score ? benchmark : leadingBenchmark,
    );

    this.logTopBenchmarks(benchmarks);
    return bestBenchmark.params;
  }

  private logTopBenchmarks(benchmarks: AutoParamsBenchmark[]): void {
    const topBenchmarks: AutoParamsBenchmark[] = [...benchmarks]
      .sort((a: AutoParamsBenchmark, b: AutoParamsBenchmark) => a.score - b.score)
      .slice(-10);

    this.log();

    topBenchmarks.forEach((benchmark: AutoParamsBenchmark) => {
      const paramsText: string = Object.entries(benchmark.params)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
      this.log(paramsText, 'score:', Number(benchmark.score.toPrecision(3)));
    });

    this.log();
  }

  private countCombinations(ranges: AutoParamsParamRange[]): number {
    return ranges.reduce((count: number, range: AutoParamsParamRange) => count * range.values.length, 1);
  }

  private buildRanges(paramRanges: StrategyParamRanges): AutoParamsParamRange[] {
    return Object.entries(paramRanges).map(([key, { min, max, step }]) => {
      const stepCount: number = Math.floor((max - min) / step + this.FLOATING_POINT_TOLERANCE);
      const values: number[] = Array.from({ length: stepCount + 1 }, (_, i: number) => Math.round((min + i * step) * 1e10) / 1e10);
      return { key, values };
    });
  }

  private *generateCombinations(ranges: AutoParamsParamRange[]): Generator<StrategyParams> {
    if (ranges.length === 0) {
      yield {};
      return;
    }

    const indices = new Array(ranges.length).fill(0);

    while (true) {
      const combo: StrategyParams = {};
      for (let i = 0; i < ranges.length; i++) combo[ranges[i].key] = ranges[i].values[indices[i]];
      yield combo;

      let carry = 1;

      for (let i = ranges.length - 1; i >= 0 && carry; i--) {
        indices[i]++;

        if (indices[i] >= ranges[i].values.length) {
          indices[i] = 0;
        } else {
          carry = 0;
        }
      }

      if (carry) break;
    }
  }
}
