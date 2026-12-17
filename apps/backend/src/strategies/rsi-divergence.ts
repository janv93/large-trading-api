import { BacktestSignal, Bar, RsiDivergenceData, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import { createSignal } from '@utils';
import Strategy from '../strategy';
import RsiDivergenceController from '../patterns/trend-line/rsi-divergence';

export default class RsiDivergence extends Strategy {
  public readonly defaultParams: StrategyParams = { minLength: 50, maxLength: 200, minStrength: 0.5, stopLoss: 0.02 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = {};
  private rsiDivergenceController = new RsiDivergenceController();

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    state.trendLines ??= {};

    this.rsiDivergenceController.stepTrendLines(bars, state.trendLines, params.minLength, params.maxLength, false, false);
    const rsiDiv: RsiDivergenceData | undefined = this.rsiDivergenceController.stepRsiDivergence(
      bars,
      state.trendLines,
      params.minStrength,
    );

    const bar: Bar = bars[bars.length - 1];
    if (!rsiDiv) return;

    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;
    const { regular, hidden } = rsiDiv;

    const strength: number = (regular ?? 0) + (hidden ?? 0);

    if (strength > 0) {
      signals.push(
        createSignal({
          uniqueIdentifier: rsiDiv.originTrendLines,
          signal: Signal.Buy,
          size: strength,
          price: closePrice,
          positionExitTrigger: { tSl: { stopLoss: params.stopLoss } },
        }),
      );
    } else if (strength < 0) {
      signals.push(
        createSignal({
          uniqueIdentifier: rsiDiv.originTrendLines,
          signal: Signal.Sell,
          size: Math.abs(strength),
          price: closePrice,
          positionExitTrigger: { tSl: { stopLoss: params.stopLoss } },
        }),
      );
    }
  }
}
