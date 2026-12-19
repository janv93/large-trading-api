import { Bar } from '@shared';
import { DataItem, ISeriesApi, SeriesType, Time } from 'lightweight-charts';

export function drawChangedPoints(
  series: ISeriesApi<SeriesType>,
  drawnBars: Bar[],
  bars: Bar[],
  changedIndices: number[],
  getPoint: (bar: Bar) => DataItem<Time> | undefined,
): void {
  const firstChangedIndex: number | undefined = changedIndices.find((i) => !isSamePoint(drawnBars[i], bars[i], getPoint));
  if (firstChangedIndex === undefined) return;

  const laterPointCount: number = drawnBars.slice(firstChangedIndex + 1).filter((b) => getPoint(b)).length;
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
