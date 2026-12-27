import { BacktestSignal, Bars, isExitSignal, opensPosition, StrategyParamRanges, StrategyParams } from '@shared';
import { AutoParamsBenchmark, AutoParamsTickerMetrics } from '@interfaces';
import Base from '../../base';
import { calcSharpe } from '@utils';

export default class AutoParams extends Base {
  private readonly FLOATING_POINT_TOLERANCE = 1e-9;

  public static calcTickerMetrics(bars: Bars): AutoParamsTickerMetrics {
    const profitChanges: number[] = [];
    let previousProfit = 0;
    let signalCount = 0;

    for (let i = 0; i < bars.lengthAtIndex; i++) {
      const profit = bars.profitsWithCosts.at(i);
      if (profit !== previousProfit) profitChanges.push(profit - previousProfit);
      previousProfit = profit;
      signalCount += bars.getSignals(i).filter((s: BacktestSignal) => isExitSignal(s.signal) || opensPosition(s)).length;
    }

    const rawProfit: number = bars.profitsWithCosts.at(bars.index);
    const sqrtProfit = Math.sign(rawProfit) * Math.sqrt(Math.abs(rawProfit));
    const sharpe: number = calcSharpe(profitChanges);
    return { sqrtProfit, sharpe, signalCount };
  }

  public getCombinations(autoParamsRanges: StrategyParamRanges): StrategyParams[] {
    let combinations: StrategyParams[] = [{}];

    for (const [key, { min, max, step }] of Object.entries(autoParamsRanges)) {
      const stepCount: number = Math.floor((max - min) / step + this.FLOATING_POINT_TOLERANCE);
      const values: number[] = Array.from({ length: stepCount + 1 }, (_, i: number) => Math.round((min + i * step) * 1e10) / 1e10);
      const nextCombinations: StrategyParams[] = [];

      for (const combination of combinations) {
        for (const value of values) nextCombinations.push({ ...combination, [key]: value });
      }

      combinations = nextCombinations;
    }

    return combinations;
  }

  public getBestParams(combinations: StrategyParams[], tickerMetrics: AutoParamsTickerMetrics[][]): StrategyParams {
    const benchmarks: AutoParamsBenchmark[] = combinations.map((params: StrategyParams, i: number) => ({
      score: this.calcScore(tickerMetrics[i]),
      params,
    }));

    const bestBenchmark: AutoParamsBenchmark = benchmarks.reduce((leadingBenchmark: AutoParamsBenchmark, benchmark: AutoParamsBenchmark) =>
      benchmark.score > leadingBenchmark.score ? benchmark : leadingBenchmark,
    );

    this.logTopBenchmarks(benchmarks);
    return bestBenchmark.params;
  }

  private calcScore(metrics: AutoParamsTickerMetrics[]): number {
    const totalWeight = metrics.reduce((sum, tickerMetrics) => sum + Math.sqrt(tickerMetrics.signalCount), 0);
    if (totalWeight === 0) return 0;

    // less signals = less weight
    const averageSqrtProfit: number =
      metrics.reduce((sum, tickerMetrics) => sum + tickerMetrics.sqrtProfit * Math.sqrt(tickerMetrics.signalCount), 0) / totalWeight;
    const direction: number = averageSqrtProfit < 0 ? -1 : 1;
    const sameDirectionWeight: number = metrics.reduce(
      (sum, tickerMetrics) => sum + (tickerMetrics.sqrtProfit * direction > 0 ? Math.sqrt(tickerMetrics.signalCount) : 0),
      0,
    );
    const averageSameDirectionSharpe: number =
      sameDirectionWeight === 0
        ? 0
        : metrics.reduce(
            (sum, tickerMetrics) =>
              sum +
              (tickerMetrics.sqrtProfit * direction > 0 ? tickerMetrics.sharpe * direction * Math.sqrt(tickerMetrics.signalCount) : 0),
            0,
          ) / sameDirectionWeight;
    const sameDirectionRatio: number = sameDirectionWeight / totalWeight;
    return averageSqrtProfit * sameDirectionRatio * averageSameDirectionSharpe;
  }

  private logTopBenchmarks(benchmarks: AutoParamsBenchmark[]): void {
    const topBenchmarks: AutoParamsBenchmark[] = [...benchmarks]
      .sort((a: AutoParamsBenchmark, b: AutoParamsBenchmark) => a.score - b.score)
      .slice(-10);

    this.log();

    for (const benchmark of topBenchmarks) {
      const paramsText: string = Object.entries(benchmark.params)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
      this.log(paramsText, 'score:', Number(benchmark.score.toPrecision(3)));
    }

    this.log();
  }
}
