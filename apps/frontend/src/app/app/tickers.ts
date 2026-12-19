import { Bar } from '@shared';

export function getTickerKey(bar: Bar): string {
  return [bar.exchange, bar.symbol, bar.feed].join(':');
}

export function findBarIndex(bars: Bar[], openTime: number): number {
  let lowIndex: number = 0;
  let highIndex: number = bars.length - 1;

  while (lowIndex <= highIndex) {
    const middleIndex: number = Math.floor((lowIndex + highIndex) / 2);
    const middleOpenTime: number = bars[middleIndex].times.open;
    if (middleOpenTime === openTime) return middleIndex;

    if (middleOpenTime < openTime) {
      lowIndex = middleIndex + 1;
    } else {
      highIndex = middleIndex - 1;
    }
  }

  return -1;
}
