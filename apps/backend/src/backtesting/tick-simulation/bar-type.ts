import { BarPrices, Bars } from '@shared';

export const PAST_BAR_COUNT = 10;
const POSITION_BORDERS: number[] = [0.2, 0.4, 0.6, 0.8];
export const HEIGHT_BORDERS: number[] = [0.75, 1.1, 1.4, 1.8, 2.4, 3.5];
const PAST_PRICE_CHANGE_BORDERS: number[] = [-0.85, 0.85];

export const BAR_TYPES: string[] = getSections(POSITION_BORDERS).flatMap((openSection) =>
  getSections(POSITION_BORDERS).flatMap((closeSection) =>
    getSections(HEIGHT_BORDERS).flatMap((heightSection) =>
      getSections(PAST_PRICE_CHANGE_BORDERS).map((pastPriceChangeSection) =>
        createBarType(openSection, closeSection, heightSection, pastPriceChangeSection),
      ),
    ),
  ),
);

export function getBarType(bars: Bars, i: number): string {
  const { open, high, low, close }: BarPrices = bars.getPrices(i);
  const barHeight: number = high - low;
  const usualBarHeight: number = calcUsualBarHeight(bars, i);
  const pastPriceChange: number = open - bars.openPrices.at(Math.max(0, i - PAST_BAR_COUNT));
  const openSection: number = getSection((open - low) / barHeight, POSITION_BORDERS);
  const closeSection: number = getSection((close - low) / barHeight, POSITION_BORDERS);
  const heightSection: number = getSection(barHeight / usualBarHeight, HEIGHT_BORDERS);
  const pastPriceChangeSection: number = getSection(pastPriceChange / usualBarHeight, PAST_PRICE_CHANGE_BORDERS);
  return createBarType(openSection, closeSection, heightSection, pastPriceChangeSection);
}

export function getNextSmallerBarType(barType: string): string {
  const [openSection, closeSection, heightSection, pastPriceChangeSection]: number[] = Array.from(barType, Number);
  return createBarType(openSection, closeSection, heightSection - 1, pastPriceChangeSection);
}

export function calcUsualBarHeight(bars: Bars, i: number): number {
  const firstIndex: number = Math.max(0, i - PAST_BAR_COUNT);
  let heightSum = 0;
  for (let j = firstIndex; j < i; j++) heightSum += calcBarHeight(bars, j);
  return heightSum > 0 ? heightSum / (i - firstIndex) : calcBarHeight(bars, i);
}

function createBarType(openSection: number, closeSection: number, heightSection: number, pastPriceChangeSection: number): string {
  return `${openSection}${closeSection}${heightSection}${pastPriceChangeSection}`;
}

function calcBarHeight(bars: Bars, i: number): number {
  return bars.highPrices.at(i) - bars.lowPrices.at(i);
}

function getSections(borders: number[]): number[] {
  return [0, ...borders.map((_border: number, i: number) => i + 1)];
}

function getSection(value: number, borders: number[]): number {
  return borders.filter((border: number) => value >= border).length;
}
