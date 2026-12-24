import { Bars } from '@shared';

export function getTickerKey(bars: Bars): string {
  return [bars.exchange, bars.symbol, bars.feed].join(':');
}
