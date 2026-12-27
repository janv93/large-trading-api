import { Bars } from '@shared';
import { DataItem, ISeriesApi, SeriesType, Time } from 'lightweight-charts';

export function drawChangedPoints(
  series: ISeriesApi<SeriesType>,
  drawnBars: Bars,
  bars: Bars,
  changedIndices: number[],
  getPoint: (bars: Bars, i: number) => DataItem<Time> | undefined,
): void {
  const firstChangedIndex: number | undefined = changedIndices.find((i) => !isSamePoint(drawnBars, bars, i, getPoint));
  if (firstChangedIndex === undefined) return;

  let laterPointCount = 0;

  for (let i = firstChangedIndex + 1; i < drawnBars.lengthAtIndex; i++) {
    if (getPoint(drawnBars, i)) laterPointCount++;
  }

  series.pop(laterPointCount);

  for (let i = firstChangedIndex; i < bars.lengthAtIndex; i++) {
    const point: DataItem<Time> | undefined = getPoint(bars, i);
    if (point) series.update(point);
  }
}

function isSamePoint(drawnBars: Bars, bars: Bars, i: number, getPoint: (bars: Bars, i: number) => DataItem<Time> | undefined): boolean {
  const drawnPoint: DataItem<Time> | undefined = i < drawnBars.lengthAtIndex ? getPoint(drawnBars, i) : undefined;
  return JSON.stringify(drawnPoint) === JSON.stringify(getPoint(bars, i));
}
