import { Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

export default class Example extends Strategy {
  public readonly defaultParams: StrategyParams = { size: 10 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { size: { min: 5, max: 20, step: 5 } };

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    const interval = Math.floor(1000 / 11);
    const i: number = bars.length - 1;
    const bar: Bar = bars[i];
    const closePrice: number = bar.prices.close;

    if (i === interval * 0) bar.backtest.signals.push({ signal: Signal.Buy, size: params.size, price: closePrice });
    if (i === interval * 1) bar.backtest.signals.push({ signal: Signal.ExitAll, price: closePrice });
    if (i === interval * 2) bar.backtest.signals.push({ signal: Signal.Sell, size: params.size, price: closePrice });
    if (i === interval * 3) bar.backtest.signals.push({ signal: Signal.ExitAll, price: closePrice });
    if (i === interval * 4) bar.backtest.signals.push({ signal: Signal.Buy, size: params.size, price: closePrice });

    if (i === interval * 5)
      bar.backtest.signals.push({
        signal: Signal.Exit,
        price: closePrice,
        entrySignalReferences: [{ barIndex: interval * 4, signalIndex: 0 }],
      });
    if (i === interval * 6)
      bar.backtest.signals.push({
        signal: Signal.Buy,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tpSl: { takeProfit: 0.05, stopLoss: 0.02 } },
      });
    if (i === interval * 7)
      bar.backtest.signals.push({
        signal: Signal.Sell,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tSl: { stopLoss: 0.03 } },
      });
    if (i === interval * 8)
      bar.backtest.signals.push({
        signal: Signal.Buy,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tSl: { stopLoss: 0.03, percentOfProfit: 0.5 } },
      });

    state.barDone = true;
  }
}
