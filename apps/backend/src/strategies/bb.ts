import { Bars, Indicator, NumberColumn, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import { BollingerBand } from '@interfaces';
import { createSignal } from '@utils';
import Strategy from '../strategy';
import { stepBb } from '../patterns/indicators/bb';

export default class Bb extends Strategy {
  public readonly defaultParams: StrategyParams = { period: 21 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { period: { min: 10, max: 30, step: 5 } };

  public stepSetSignals(bars: Bars, _state: any, params: StrategyParams): void {
    stepBb(bars, params.period);

    const i: number = bars.index;
    const lowerBands: NumberColumn = bars.getIndicator(Indicator.LowerBollingerBand);
    const upperBands: NumberColumn = bars.getIndicator(Indicator.UpperBollingerBand);
    if (!lowerBands.has(i)) return;

    const lowerBand: number = lowerBands.at(i);
    const upperBand: number = upperBands.at(i);
    const THRESHOLD = 0.003;
    const TAKE_PROFIT = THRESHOLD * 4;
    const STOP_LOSS = THRESHOLD * 1;
    const closePrice: number = bars.closePrices.at(i);

    if (closePrice < lowerBand - lowerBand * THRESHOLD) {
      bars.addSignal(
        createSignal({
          uniqueIdentifier: { period: params.period, band: BollingerBand.Lower },
          signal: Signal.Buy,
          size: 1,
          price: closePrice,
          positionExitTrigger: { tpSl: { takeProfit: TAKE_PROFIT, stopLoss: STOP_LOSS } },
        }),
      );
    } else if (closePrice > upperBand + upperBand * THRESHOLD) {
      bars.addSignal(
        createSignal({
          uniqueIdentifier: { period: params.period, band: BollingerBand.Upper },
          signal: Signal.Sell,
          size: 1,
          price: closePrice,
          positionExitTrigger: { tpSl: { takeProfit: TAKE_PROFIT, stopLoss: STOP_LOSS } },
        }),
      );
    }
  }
}
