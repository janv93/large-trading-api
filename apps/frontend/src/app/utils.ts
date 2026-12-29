import { Bars } from '@shared';

export function getBarProfit(bars: Bars, i: number, includeCosts: boolean): number {
  return (includeCosts ? bars.profitsWithCosts : bars.profitsWithoutCosts).at(i);
}

export function isRoundedToZero(value: number, fractionDigits: number): boolean {
  return value !== 0 && Number(value.toFixed(fractionDigits)) === 0;
}
