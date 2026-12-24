import { Bars, Signal, StrategyParamRanges, StrategyParams, TrendLine, TrendLinePosition } from '@shared';
import Strategy from '../strategy';
import TrendLineController from '../patterns/trend-line/trend-line';
import { calcAverageAbsoluteRelativeChange } from '@utils';

export default class TrendLineBreakthrough extends Strategy {
  public readonly defaultParams: StrategyParams = { percentOfProfit: 0.5 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { percentOfProfit: { min: 0.1, max: 0.7, step: 0.1 } };
  private trendLineController = new TrendLineController();
  private readonly EXIT_MODE: string = 'tSl';

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    state.trendLines ??= {};

    this.trendLineController.stepTrendLines(bars, state.trendLines, 40, 200, true, true);
    const breakthroughs: TrendLine[] = this.trendLineController.stepTrendLineBreakthroughs(bars, state.trendLines, true);
    if (!breakthroughs.length) return;

    const highPrice: number = bars.highPrices.at(bars.index);
    const lowPrice: number = bars.lowPrices.at(bars.index);

    breakthroughs.forEach((trendLine: TrendLine) => {
      const score: number = trendLine.length / 100;
      const breakthroughPrice: number = trendLine.function.getY(trendLine.breakThroughIndex!);
      const entryPrice: number = Math.min(highPrice, Math.max(lowPrice, breakthroughPrice));
      const trendLineCloses: number[] = bars.closePrices.slice(trendLine.startIndex, trendLine.endIndex);
      const averagePriceChange: number = calcAverageAbsoluteRelativeChange(trendLineCloses);
      const entryDistance: number = Math.abs(entryPrice - breakthroughPrice) / breakthroughPrice;
      if (entryDistance > averagePriceChange * 0.5) return;

      const signal: Signal = trendLine.position === TrendLinePosition.Above ? Signal.Buy : Signal.Sell;
      const takeProfit: number = averagePriceChange * 5;
      const stopLoss: number = averagePriceChange * 2;
      this.enterPosition(bars, signal, score, entryPrice, takeProfit, stopLoss, params.percentOfProfit);
    });
  }

  private enterPosition(
    bars: Bars,
    signal: Signal,
    score: number,
    entryPrice: number,
    takeProfit: number,
    stopLoss: number,
    percentOfProfit: number,
  ): void {
    bars.addSignal({
      signal,
      size: score,
      price: entryPrice,
      positionExitTrigger: this.EXIT_MODE === 'tpSl' ? { tpSl: { stopLoss, takeProfit } } : { tSl: { stopLoss, percentOfProfit } },
    });
  }
}
