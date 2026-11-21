import { BacktestSignal, Bar, calcAverageChangeInPercent, Signal, TrendLine, TrendLinePosition } from '@shared';
import Base from '../base';
import TrendLineController from '../patterns/trend-line/trend-line';

export default class TrendLineBreakthrough extends Base {
  private trendLineController = new TrendLineController();
  private strategy = 'tSl'; // 'tpSl' or 'tSl'

  public stepSetSignals(bars: Bar[], state: any, params: any): void {
    const percentOfProfit: number = Number(params.percentOfProfit);
    state.trendLines ??= {};

    this.trendLineController.stepTrendLines(bars, state.trendLines, 40, 200, true, true);
    const breakthroughs: TrendLine[] = this.trendLineController.stepTrendLineBreakthroughs(bars, state.trendLines, true);

    const bar: Bar = bars[bars.length - 1];
    if (!breakthroughs.length) return;

    breakthroughs.forEach((trendLine: TrendLine) => {
      const length: number = trendLine.length;
      const position: TrendLinePosition = trendLine.position;
      const score: number = length / 100;
      const breakthoughPrice: number = trendLine.function.getY(trendLine.breakThroughIndex!);
      const entryPrice: number = Math.min(bar.prices.high, Math.max(bar.prices.low, breakthoughPrice));
      const trendLineCloses: number[] = bars.slice(trendLine.startIndex, trendLine.endIndex).map((b) => b.prices.close);
      const averagePriceChange: number = calcAverageChangeInPercent(trendLineCloses);
      const entryDistance: number = Math.abs(entryPrice - breakthoughPrice) / breakthoughPrice;
      if (entryDistance > averagePriceChange * 0.5) return;

      const tp: number = averagePriceChange * 5;
      const sl: number = averagePriceChange * 2;

      if (position === TrendLinePosition.Above) {
        this.openBuyPosition(bar, trendLine, score, entryPrice, tp, sl, percentOfProfit);
      } else if (position === TrendLinePosition.Below) {
        this.openSellPosition(bar, trendLine, score, entryPrice, tp, sl, percentOfProfit);
      }
    });
  }

  private openBuyPosition(
    bar: Bar,
    trendLine: TrendLine,
    score: number,
    entryPrice: number,
    tp: number,
    sl: number,
    percentOfProfit: number,
  ): void {
    const signals: BacktestSignal[] = bar.backtest.signals;

    signals.push({
      signal: Signal.Buy,
      size: score,
      price: entryPrice,
      positionCloseTrigger:
        this.strategy === 'tpSl'
          ? {
              tpSl: {
                stopLoss: sl,
                takeProfit: tp,
              },
            }
          : {
              tSl: {
                stopLoss: sl,
                percentOfProfit,
              },
            },
    });
  }

  private openSellPosition(
    bar: Bar,
    trendLine: TrendLine,
    score: number,
    entryPrice: number,
    tp: number,
    sl: number,
    percentOfProfit: number,
  ): void {
    const signals: BacktestSignal[] = bar.backtest.signals;

    signals.push({
      signal: Signal.Sell,
      size: score,
      price: entryPrice,
      positionCloseTrigger:
        this.strategy === 'tpSl'
          ? {
              tpSl: {
                stopLoss: sl,
                takeProfit: tp,
              },
            }
          : {
              tSl: {
                stopLoss: sl,
                percentOfProfit,
              },
            },
    });
  }
}
