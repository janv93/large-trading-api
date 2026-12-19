import { Bar } from '@shared';
import { PriceFormatCustom } from 'lightweight-charts';

const minimumPriceDecimals: number = 2;
const minimumSignificantDigits: number = 4;

export function getPriceDecimals(bars: Bar[]): number {
  const lowestPrice: number = bars.reduce((lowestLow: number, bar: Bar) => Math.min(lowestLow, bar.prices.low), Infinity);
  const orderOfMagnitude: number = Math.floor(Math.log10(lowestPrice));
  return Math.max(minimumPriceDecimals, minimumSignificantDigits - 1 - orderOfMagnitude);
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
