import { Bar } from '@shared';
import { DataItem, ISeriesApi, SeriesType, Time } from 'lightweight-charts';

export function drawChangedPoints(
  series: ISeriesApi<SeriesType>,
  drawnBars: Bar[],
  bars: Bar[],
  changedIndices: number[],
  getPoint: (bar: Bar) => DataItem<Time> | undefined,
): void {
  const firstChangedIndex: number | undefined = changedIndices.find((index) => !isSamePoint(drawnBars[index], bars[index], getPoint));
  if (firstChangedIndex === undefined) return;

  const laterPointCount: number = drawnBars.slice(firstChangedIndex + 1).filter((bar) => getPoint(bar)).length;
  series.pop(laterPointCount);

  bars.slice(firstChangedIndex).forEach((bar: Bar) => {
    const point: DataItem<Time> | undefined = getPoint(bar);
    if (point) series.update(point);
  });
}

function isSamePoint(drawnBar: Bar | undefined, bar: Bar, getPoint: (bar: Bar) => DataItem<Time> | undefined): boolean {
  const drawnPoint: DataItem<Time> | undefined = drawnBar ? getPoint(drawnBar) : undefined;
  return JSON.stringify(drawnPoint) === JSON.stringify(getPoint(bar));
}
