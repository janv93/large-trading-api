import { BacktestSignal, Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import { BollingerBand } from '@interfaces';
import { createSignal } from '@utils';
import Strategy from '../strategy';
import { stepBb } from '../patterns/indicators/bb';

export default class Bb extends Strategy {
  public readonly defaultParams: StrategyParams = { period: 21 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { period: { min: 10, max: 30, step: 5 } };

  public stepSetSignals(bars: Bar[], _state: any, params: StrategyParams): void {
    stepBb(bars, params.period);

    const bar: Bar = bars[bars.length - 1];
    if (!bar.indicators?.bb) return;

    const { bb } = bar.indicators;
    const threshold = 0.003;
    const takeProfit = threshold * 4;
    const stopLoss = threshold * 1;
    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;

    if (closePrice < bb.lower - bb.lower * threshold) {
      signals.push(
        createSignal({
          uniqueIdentifier: { period: params.period, band: BollingerBand.Lower },
          signal: Signal.Buy,
          size: 1,
          price: closePrice,
          positionExitTrigger: { tpSl: { takeProfit, stopLoss } },
        }),
      );
    } else if (closePrice > bb.upper + bb.upper * threshold) {
      signals.push(
        createSignal({
          uniqueIdentifier: { period: params.period, band: BollingerBand.Upper },
          signal: Signal.Sell,
          size: 1,
          price: closePrice,
          positionExitTrigger: { tpSl: { takeProfit, stopLoss } },
        }),
      );
    }
  }
}
