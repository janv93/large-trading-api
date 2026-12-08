import { Bar } from '@shared';
import { ISeriesApi, SeriesDataItemTypeMap, SeriesType } from 'lightweight-charts';

export function drawChangedPoints(
  series: ISeriesApi<SeriesType>,
  drawnBars: Bar[],
  bars: Bar[],
  changedIndices: number[],
  getPoint: (bar: Bar) => SeriesDataItemTypeMap[SeriesType] | undefined,
): void {
  const firstChangedIndex: number | undefined = changedIndices.find((index) => !isSamePoint(drawnBars[index], bars[index], getPoint));
  if (firstChangedIndex === undefined) return;

  const laterPointCount: number = drawnBars.slice(firstChangedIndex + 1).filter((bar) => getPoint(bar)).length;
  series.pop(laterPointCount);

  bars.slice(firstChangedIndex).forEach((bar: Bar) => {
    const point: SeriesDataItemTypeMap[SeriesType] | undefined = getPoint(bar);
    if (point) series.update(point);
  });
}

function isSamePoint(
  drawnBar: Bar | undefined,
  bar: Bar,
  getPoint: (bar: Bar) => SeriesDataItemTypeMap[SeriesType] | undefined,
): boolean {
  const drawnPoint: SeriesDataItemTypeMap[SeriesType] | undefined = drawnBar ? getPoint(drawnBar) : undefined;
  return JSON.stringify(drawnPoint) === JSON.stringify(getPoint(bar));
}
