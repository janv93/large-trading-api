import { BacktestSignal, Bar, BarCandlestickPatterns, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import { BearishCandlestickPattern, BullishCandlestickPattern } from '@interfaces';
import Strategy from '../strategy';
import CandlestickPatternsController from '../patterns/candlestick-patterns';

export default class CandlestickPatterns extends Strategy {
  public readonly defaultParams: StrategyParams = { minScore: 3 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { minScore: { min: 2, max: 3, step: 1 } };
  private controller = new CandlestickPatternsController();

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    const TAKE_PROFIT: number = 4;
    const STOP_LOSS: number = 2;
    state.barDone = true; // the decision uses only completed candles and this bar's open, so later ticks cannot change it
    this.controller.stepCandlestickPatterns(bars);
    const patterns: BarCandlestickPatterns | undefined = bars.at(-2)?.candlestickPatterns;
    if (!patterns) return;

    const bar: Bar = bars[bars.length - 1];
    const signals: BacktestSignal[] = bar.backtest.signals;
    const openPrice: number = bar.prices.open;

    const bullishScore: number = Object.values(BullishCandlestickPattern).filter((pattern) => patterns[pattern]).length;
    const bearishScore: number = Object.values(BearishCandlestickPattern).filter((pattern) => patterns[pattern]).length;
    const netScore: number = bullishScore - bearishScore;

    if (netScore >= params.minScore) {
      signals.push({
        signal: Signal.Buy,
        size: Math.abs(netScore),
        price: openPrice,
        positionExitTrigger: { tpSl: { takeProfit: TAKE_PROFIT, stopLoss: STOP_LOSS, asVolatilityFactor: true } },
      });
    } else if (netScore <= -params.minScore) {
      signals.push({
        signal: Signal.Sell,
        size: Math.abs(netScore),
        price: openPrice,
        positionExitTrigger: { tpSl: { takeProfit: TAKE_PROFIT, stopLoss: STOP_LOSS, asVolatilityFactor: true } },
      });
    }
  }
}
