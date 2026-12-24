import { Bars } from '@shared';
import { PriceFormatCustom } from 'lightweight-charts';

const MINIMUM_PRICE_DECIMALS: number = 2;
const MINIMUM_SIGNIFICANT_DIGITS: number = 4;

export function getPriceDecimals(bars: Bars): number {
  const lowestPrice: number = bars.lowPrices.getValues().reduce((lowestLow: number, low: number) => Math.min(lowestLow, low), Infinity);
  const orderOfMagnitude: number = Math.floor(Math.log10(lowestPrice));
  return Math.max(MINIMUM_PRICE_DECIMALS, MINIMUM_SIGNIFICANT_DIGITS - 1 - orderOfMagnitude);
}

export function createPriceFormat(decimals: number): PriceFormatCustom {
  return { type: 'custom', minMove: 10 ** -decimals, formatter: (price: number) => formatPrice(price, decimals) };
}

export function formatPrice(price: number, decimals: number): string {
  if (price >= 1000 && price % 1000 === 0) return price / 1000 + 'k';
  if (Math.abs(price) >= 1000) return Math.round(price).toLocaleString('en-US');
  if (price % 1 === 0) return price.toFixed(0);
  return price.toFixed(decimals);
}
