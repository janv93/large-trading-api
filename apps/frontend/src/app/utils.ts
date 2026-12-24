import { Bars } from '@shared';

export function getBarProfit(bars: Bars, i: number, includeCosts: boolean): number {
  return (includeCosts ? bars.profitsWithCosts : bars.profitsWithoutCosts).at(i);
}
