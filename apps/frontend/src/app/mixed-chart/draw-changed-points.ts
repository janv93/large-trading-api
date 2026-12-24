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

  const laterDrawnIndices: number[] = drawnBars.getIndices().slice(firstChangedIndex + 1);
  series.pop(laterDrawnIndices.filter((i) => getPoint(drawnBars, i)).length);

  const changedAndLaterIndices: number[] = bars.getIndices().slice(firstChangedIndex);

  changedAndLaterIndices.forEach((i) => {
    const point: DataItem<Time> | undefined = getPoint(bars, i);
    if (point) series.update(point);
  });
}

function isSamePoint(drawnBars: Bars, bars: Bars, i: number, getPoint: (bars: Bars, i: number) => DataItem<Time> | undefined): boolean {
  const drawnPoint: DataItem<Time> | undefined = i < drawnBars.count ? getPoint(drawnBars, i) : undefined;
  return JSON.stringify(drawnPoint) === JSON.stringify(getPoint(bars, i));
}
