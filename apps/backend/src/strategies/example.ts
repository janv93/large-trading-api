import { BacktestSignal, Bar, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';

export default class Example extends Strategy {
  public readonly defaultParams: StrategyParams = { size: 10 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { size: { min: 5, max: 20, step: 5 } };

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    const INTERVAL = Math.floor(1000 / 11);
    const i: number = bars.length - 1;
    const bar: Bar = bars[i];
    const signals: BacktestSignal[] = bar.backtest.signals;
    const closePrice: number = bar.prices.close;

    if (i === INTERVAL * 0) signals.push({ signal: Signal.Buy, size: params.size, price: closePrice });
    if (i === INTERVAL * 1) signals.push({ signal: Signal.ExitAll, price: closePrice });
    if (i === INTERVAL * 2) signals.push({ signal: Signal.Sell, size: params.size, price: closePrice });
    if (i === INTERVAL * 3) signals.push({ signal: Signal.ExitAll, price: closePrice });
    if (i === INTERVAL * 4) signals.push({ signal: Signal.Buy, size: params.size, price: closePrice });

    if (i === INTERVAL * 5)
      signals.push({
        signal: Signal.Exit,
        price: closePrice,
        entrySignalReferences: [{ barIndex: INTERVAL * 4, signalIndex: 0 }],
      });
    if (i === INTERVAL * 6)
      signals.push({
        signal: Signal.Buy,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tpSl: { takeProfit: 0.05, stopLoss: 0.02 } },
      });
    if (i === INTERVAL * 7)
      signals.push({
        signal: Signal.Sell,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tSl: { stopLoss: 0.03 } },
      });
    if (i === INTERVAL * 8)
      signals.push({
        signal: Signal.Buy,
        size: params.size,
        price: closePrice,
        positionExitTrigger: { tSl: { stopLoss: 0.03, percentOfProfit: 0.5 } },
      });

    state.barDone = true;
  }
}
