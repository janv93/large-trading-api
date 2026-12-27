import { Bars, Direction, MarketStructureStats, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import MarketStructureController from '../patterns/pivot-point/market-structure';

export default class MarketStructure extends Strategy {
  public readonly defaultParams: StrategyParams = { space: 5 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { space: { min: 3, max: 10, step: 1 } };
  private readonly controller = new MarketStructureController();

  public stepSetSignals(bars: Bars, state: any, params: StrategyParams): void {
    state.marketStructure ??= {};
    const reversal: Direction | undefined = this.controller.stepMarketStructure(bars, state.marketStructure, params.space);
    const previousTrend: MarketStructureStats | undefined = bars.marketStructures.get(bars.index - 1);

    if (reversal && previousTrend && previousTrend.streak > 4) {
      bars.addSignal({
        signal: reversal === Direction.Up ? Signal.Buy : Signal.Sell,
        size: previousTrend.streak,
        price: bars.closePrices.at(bars.index),
      });

      state.barDone = true;
    }
  }
}
