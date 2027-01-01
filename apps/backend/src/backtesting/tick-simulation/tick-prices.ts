import { BarPrices, Bars, Exchange } from '@shared';
import { TickPatterns } from '@interfaces';
import { timeframeToMilliseconds } from '@utils';
import { getBarType } from './bar-type';

const GOLDEN_RATIO = 0.618034;
const MAX_PRICE_STEPS_PER_UNIT = 1e12;

export function getTickPrices(bars: Bars, i: number, tickPatterns: TickPatterns): number[] {
  const barPrices: BarPrices = bars.getPrices(i);
  const { open, high, low, close }: BarPrices = barPrices;
  if (high === low) return [open];

  const pattern: number[] = getPattern(tickPatterns[getBarType(bars, i)], bars, i);

  const patternPrices: number[] = pattern.map((percentOfBarHeight: number) => {
    const share: number = percentOfBarHeight / 100;
    return low * (1 - share) + high * share;
  });

  const isStock: boolean = bars.exchange === Exchange.Alpaca;
  const prices: number[] = [open, ...(isStock ? patternPrices : getPricesOnSteps(patternPrices, barPrices)), close];
  return prices.filter((price: number, tick: number) => price !== prices[tick - 1]);
}

function getPricesOnSteps(prices: number[], barPrices: BarPrices): number[] {
  const stepsPerUnit: number = getPriceStepsPerUnit(barPrices);
  return prices.map((price: number) => Math.round(price * stepsPerUnit) / stepsPerUnit);
}

function getPriceStepsPerUnit({ open, high, low, close }: BarPrices): number {
  let stepsPerUnit = 1;

  for (const price of [open, high, low, close]) {
    while (stepsPerUnit < MAX_PRICE_STEPS_PER_UNIT && Math.round(price * stepsPerUnit) / stepsPerUnit !== price) stepsPerUnit *= 10;
  }

  return stepsPerUnit;
}

function getPattern(patterns: number[][], bars: Bars, i: number): number[] {
  const barNumber: number = Math.floor(bars.openTimes.at(i) / timeframeToMilliseconds(bars.timeframe));
  const evenlySpreadShare: number = (barNumber * GOLDEN_RATIO) % 1;
  return patterns[Math.floor(evenlySpreadShare * patterns.length)];
}
