import { Bar } from '@shared';

export function getBarProfit(bar: Bar, includeCosts: boolean): number {
  return (includeCosts ? bar.backtest.profitWithCosts : bar.backtest.profitWithoutCosts) ?? 0;
}
