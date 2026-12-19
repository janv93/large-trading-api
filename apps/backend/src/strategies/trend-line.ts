import { Bar, Signal, StrategyParamRanges, StrategyParams, TrendLine, TrendLinePosition } from '@shared';
import Strategy from '../strategy';
import TrendLineController from '../patterns/trend-line/trend-line';
import { calcAverageChangeInPercent } from '@utils';

export default class TrendLineBreakthrough extends Strategy {
  public readonly defaultParams: StrategyParams = { percentOfProfit: 0.5 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { percentOfProfit: { min: 0.1, max: 0.7, step: 0.1 } };
  private trendLineController = new TrendLineController();
  private strategy = 'tSl'; // 'tpSl' or 'tSl'

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    state.trendLines ??= {};

    this.trendLineController.stepTrendLines(bars, state.trendLines, 40, 200, true, true);
    const breakthroughs: TrendLine[] = this.trendLineController.stepTrendLineBreakthroughs(bars, state.trendLines, true);

    const bar: Bar = bars[bars.length - 1];
    if (!breakthroughs.length) return;

    breakthroughs.forEach((trendLine: TrendLine) => {
      const score: number = trendLine.length / 100;
      const breakthroughPrice: number = trendLine.function.getY(trendLine.breakThroughIndex!);
      const entryPrice: number = Math.min(bar.prices.high, Math.max(bar.prices.low, breakthroughPrice));
      const trendLineCloses: number[] = bars
        .slice(trendLine.startIndex, trendLine.endIndex)
        .map((trendLineBar: Bar) => trendLineBar.prices.close);
      const averagePriceChange: number = calcAverageChangeInPercent(trendLineCloses);
      const entryDistance: number = Math.abs(entryPrice - breakthroughPrice) / breakthroughPrice;
      if (entryDistance > averagePriceChange * 0.5) return;

      const signal: Signal = trendLine.position === TrendLinePosition.Above ? Signal.Buy : Signal.Sell;
      const takeProfit: number = averagePriceChange * 5;
      const stopLoss: number = averagePriceChange * 2;
      this.enterPosition(bar, signal, score, entryPrice, takeProfit, stopLoss, params.percentOfProfit);
    });
  }

  private enterPosition(
    bar: Bar,
    signal: Signal,
    score: number,
    entryPrice: number,
    takeProfit: number,
    stopLoss: number,
    percentOfProfit: number,
  ): void {
    bar.backtest.signals.push({
      signal,
      size: score,
      price: entryPrice,
      positionExitTrigger: this.strategy === 'tpSl' ? { tpSl: { stopLoss, takeProfit } } : { tSl: { stopLoss, percentOfProfit } },
    });
  }
}
