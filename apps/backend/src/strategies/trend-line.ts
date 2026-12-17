import { BacktestSignal, Bar, Signal, StrategyParamRanges, StrategyParams, TrendLine, TrendLinePosition } from '@shared';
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
        this.enterBuyPosition(bar, score, entryPrice, tp, sl, params.percentOfProfit);
      } else if (position === TrendLinePosition.Below) {
        this.enterSellPosition(bar, score, entryPrice, tp, sl, params.percentOfProfit);
      }
    });
  }

  private enterBuyPosition(bar: Bar, score: number, entryPrice: number, tp: number, sl: number, percentOfProfit: number): void {
    const signals: BacktestSignal[] = bar.backtest.signals;

    signals.push({
      signal: Signal.Buy,
      size: score,
      price: entryPrice,
      positionExitTrigger:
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

  private enterSellPosition(bar: Bar, score: number, entryPrice: number, tp: number, sl: number, percentOfProfit: number): void {
    const signals: BacktestSignal[] = bar.backtest.signals;

    signals.push({
      signal: Signal.Sell,
      size: score,
      price: entryPrice,
      positionExitTrigger:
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
