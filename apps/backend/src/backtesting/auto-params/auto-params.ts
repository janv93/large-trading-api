import { BacktestSignal, Bars, isExitSignal, NumberColumn, opensPosition, StrategyParamRanges, StrategyParams } from '@shared';
import { AutoParamsBenchmark, AutoParamsTickerMetrics } from '@interfaces';
import Base from '../../base';
import { calcSharpe, removeFloatingPointError } from '@utils';
import { FLOATING_POINT_TOLERANCE } from '@constants';

export default class AutoParams extends Base {
  public static calcTickerMetrics(bars: Bars, includeTradingCosts: boolean): AutoParamsTickerMetrics {
    const profits: NumberColumn = includeTradingCosts ? bars.profitsWithCosts : bars.profitsWithoutCosts;
    const profitChanges: number[] = [];
    let previousProfit = 0;
    let signalCount = 0;

    for (let i = 0; i < bars.lengthAtIndex; i++) {
      const profit: number = profits.at(i);
      const profitChange: number = profit - previousProfit;
      if (Math.abs(profitChange) > FLOATING_POINT_TOLERANCE) profitChanges.push(profitChange);
      previousProfit = profit;
      signalCount += bars.getSignals(i).filter((s: BacktestSignal) => isExitSignal(s.signal) || opensPosition(s)).length;
    }

    const rawProfit: number = removeFloatingPointError(profits.at(bars.index));
    const sqrtProfit = Math.sign(rawProfit) * Math.sqrt(Math.abs(rawProfit));
    const sharpe: number = calcSharpe(profitChanges);
    return { sqrtProfit, sharpe, signalCount };
  }

  public getCombinations(autoParamsRanges: StrategyParamRanges): StrategyParams[] {
    let combinations: StrategyParams[] = [{}];

    for (const [key, { min, max, step }] of Object.entries(autoParamsRanges)) {
      const stepCount: number = Math.floor((max - min) / step + FLOATING_POINT_TOLERANCE);
      const values: number[] = Array.from({ length: stepCount + 1 }, (_, i: number) => removeFloatingPointError(min + i * step));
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
