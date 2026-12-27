import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

export default class Example extends Strategy {
  public readonly defaultParams: StrategyParams = { size: 10 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { size: { min: 5, max: 20, step: 5 } };

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    const INTERVAL = Math.floor(1000 / 11);
    const i: number = bars.index;
    const closePrice: number = bars.closePrices.at(i);

    if (i === INTERVAL * 0) bars.addSignal({ signal: Signal.Buy, size: params.size, price: closePrice });
    if (i === INTERVAL * 1) bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
    if (i === INTERVAL * 2) bars.addSignal({ signal: Signal.Sell, size: params.size, price: closePrice });
    if (i === INTERVAL * 3) bars.addSignal({ signal: Signal.ExitAll, price: closePrice });
    if (i === INTERVAL * 4) bars.addSignal({ signal: Signal.Buy, size: params.size, price: closePrice });

    if (i === INTERVAL * 5)
      bars.addSignal({
        signal: Signal.Exit,
        price: closePrice,
        entrySignalReferences: [{ barIndex: INTERVAL * 4, signalIndex: 0 }],
      });
    if (i === INTERVAL * 6)
      bars.addSignal({
        signal: Signal.Buy,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tpSl: { takeProfit: 0.05, stopLoss: 0.02 } },
      });
    if (i === INTERVAL * 7)
      bars.addSignal({
        signal: Signal.Sell,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tSl: { stopLoss: 0.03 } },
      });
    if (i === INTERVAL * 8)
      bars.addSignal({
        signal: Signal.Buy,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tSl: { stopLoss: 0.03, percentOfProfit: 0.5 } },
      });

    state.barDone = true;
  }
}
