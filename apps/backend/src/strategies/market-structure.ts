import { Bar, Direction, MarketStructureStats, Signal, StrategyParamRanges, StrategyParams } from '@shared';
import Strategy from '../strategy';
import MarketStructureController from '../patterns/pivot-point/market-structure';

export default class MarketStructure extends Strategy {
  public readonly defaultParams: StrategyParams = { space: 5 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { space: { min: 3, max: 10, step: 1 } };
  private readonly controller = new MarketStructureController();

  public stepSetSignals(bars: Bar[], state: any, params: StrategyParams): void {
    state.marketStructure ??= {};
    const reversal: Direction | undefined = this.controller.stepMarketStructure(bars, state.marketStructure, params.space);
    const previousTrend: MarketStructureStats | undefined = bars.at(-2)?.chart?.marketStructure;

    if (reversal && previousTrend && previousTrend.streak > 4) {
      bars.at(-1)!.backtest.signals.push({
        signal: reversal === Direction.Up ? Signal.Buy : Signal.Sell,
        size: previousTrend.streak,
        price: bars.at(-1)!.prices.close,
      });

      state.barDone = true;
    }
  }
}
