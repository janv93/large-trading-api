import { BacktestSignal, Bar, RsiDivergenceData, Signal } from '@shared';
import { createSignal } from '@utils';
import Base from '../base';
import RsiDivergenceController from '../patterns/trend-line/rsi-divergence';

export default class RsiDivergence extends Base {
  private rsiDivergenceController = new RsiDivergenceController();

  public stepSetSignals(bars: Bar[], state: any, params: any): void {
    const minLength: number = Number(params.minLength ?? 50);
    const maxLength: number = Number(params.maxLength ?? 200);
    const minStrength: number = Number(params.minStrength ?? 0.5);
    const stopLoss: number = Number(params.stopLoss ?? 0.02);
    state.trendLines ??= {};

    this.rsiDivergenceController.stepTrendLines(bars, state.trendLines, minLength, maxLength, false, false);
    const rsiDiv: RsiDivergenceData | undefined = this.rsiDivergenceController.stepRsiDivergence(bars, state.trendLines, minStrength);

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
          positionCloseTrigger: { tSl: { stopLoss } },
        }),
      );
    } else if (strength < 0) {
      signals.push(
        createSignal({
          uniqueIdentifier: rsiDiv.originTrendLines,
          signal: Signal.Sell,
          size: Math.abs(strength),
          price: closePrice,
          positionCloseTrigger: { tSl: { stopLoss } },
        }),
      );
    }
  }
}
