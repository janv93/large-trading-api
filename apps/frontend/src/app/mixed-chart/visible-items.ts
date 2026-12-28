import { IRange } from 'lightweight-charts';
import { ChartBarItem } from '@interfaces';

export function getVisibleItems<Item extends ChartBarItem>(itemsSortedByBar: Item[], visibleBarRange: IRange<number> | undefined): Item[] {
  if (!visibleBarRange) return itemsSortedByBar;
  const startIndex: number = getFirstIndexFrom(itemsSortedByBar, Math.floor(visibleBarRange.from));
  const lastBarIndex: number = Math.ceil(visibleBarRange.to);
  let endIndex: number = startIndex;
  while (endIndex < itemsSortedByBar.length && itemsSortedByBar[endIndex].barIndex <= lastBarIndex) endIndex++;
  return itemsSortedByBar.slice(startIndex, endIndex);
}

function getFirstIndexFrom(itemsSortedByBar: ChartBarItem[], barIndex: number): number {
  let lowIndex: number = 0;
  let highIndex: number = itemsSortedByBar.length - 1;

  while (lowIndex <= highIndex) {
    const middleIndex: number = (lowIndex + highIndex) >> 1;

    if (itemsSortedByBar[middleIndex].barIndex < barIndex) {
      lowIndex = middleIndex + 1;
    } else {
      highIndex = middleIndex - 1;
    }
  }

  return lowIndex;
}
