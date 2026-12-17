import { IRange, Time, UTCTimestamp } from 'lightweight-charts';
import { ChartTimedItem } from '@interfaces';

export function getVisibleItems<Item extends ChartTimedItem>(itemsSortedByTime: Item[], visibleRange: IRange<Time> | null): Item[] {
  if (!visibleRange) return itemsSortedByTime;
  const startIndex: number = getFirstIndexFrom(itemsSortedByTime, visibleRange.from as UTCTimestamp);
  let endIndex: number = startIndex;
  while (endIndex < itemsSortedByTime.length && itemsSortedByTime[endIndex].time <= (visibleRange.to as UTCTimestamp)) endIndex++;
  return itemsSortedByTime.slice(startIndex, endIndex);
}

function getFirstIndexFrom(itemsSortedByTime: ChartTimedItem[], time: number): number {
  let lowIndex: number = 0;
  let highIndex: number = itemsSortedByTime.length - 1;

  while (lowIndex <= highIndex) {
    const middleIndex: number = (lowIndex + highIndex) >> 1;

    if (itemsSortedByTime[middleIndex].time < time) {
      lowIndex = middleIndex + 1;
    } else {
      highIndex = middleIndex - 1;
    }
  }

  return lowIndex;
}
