import Positions from '../backtesting/backtester/positions';

export interface BacktesterState {
  positions?: Positions;
  profitWithCosts?: number;
  profitWithoutCosts?: number;
  barIndex?: number;
}
