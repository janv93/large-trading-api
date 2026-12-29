import { Bars, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import axios, { AxiosResponse } from 'axios';
import { MS_PER_SECOND } from '@constants';
import Strategy from '../strategy';

export default class Example extends Strategy {
  public readonly defaultParams: StrategyParams = { size: 10 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { size: { min: 5, max: 20, step: 5 } };

  public async stepSetSignals(bars: Bars, state: any, params: StrategyParams): Promise<void> {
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

    if (i === INTERVAL * 9) {
      const fearAndGreedIndex: number = await this.fetchFearAndGreedIndex(bars.openTimes.at(i));
      if (fearAndGreedIndex < 50) bars.addSignal({ signal: Signal.Buy, size: params.size, price: closePrice });
      if (fearAndGreedIndex >= 50) bars.addSignal({ signal: Signal.Sell, size: params.size, price: closePrice });
    }

    state.barDone = true;
  }

  private async fetchFearAndGreedIndex(time: number): Promise<number> {
    const response: AxiosResponse = await axios.get('https://api.alternative.me/fng/', { params: { limit: 0 } });
    const newestDay: any = response.data.data.find((day: any) => day.timestamp * MS_PER_SECOND <= time);
    return Number(newestDay?.value);
  }
}
