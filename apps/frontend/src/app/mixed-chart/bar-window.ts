import { Bars, NumberColumn } from '@shared';
import { CandlestickData, IRange, UTCTimestamp } from 'lightweight-charts';
import { ChartPoint } from '@interfaces';
import { getBarTime } from './chart-time';

export class BarWindow {
  constructor(
    public readonly firstBarIndex: number,
    public readonly endBarIndex: number,
    public readonly barsPerPoint: number,
  ) {}

  public getBarIndex(pointIndex: number): number {
    return this.firstBarIndex + pointIndex * this.barsPerPoint;
  }

  public getPointPosition(barIndex: number): number {
    return (barIndex - this.firstBarIndex + 0.5) / this.barsPerPoint - 0.5;
  }

  public getBarRange(pointRange: IRange<number>): IRange<number> {
    return { from: this.getBarIndex(pointRange.from), to: this.getBarIndex(pointRange.to + 1) - 1 };
  }

  public getPointRange(barRange: IRange<number>): IRange<number> {
    return {
      from: (barRange.from - this.firstBarIndex) / this.barsPerPoint,
      to: (barRange.to + 1 - this.firstBarIndex) / this.barsPerPoint - 1,
    };
  }

  public getPointTime(bars: Bars, barIndex: number): UTCTimestamp {
    const pointStartIndex: number = barIndex - ((barIndex - this.firstBarIndex) % this.barsPerPoint);
    return getBarTime(bars, pointStartIndex);
  }

  public getCandlesticks(bars: Bars): CandlestickData<UTCTimestamp>[] {
    const openPrices: Readonly<Float64Array> = bars.openPrices.getValues();
    const highPrices: Readonly<Float64Array> = bars.highPrices.getValues();
    const lowPrices: Readonly<Float64Array> = bars.lowPrices.getValues();
    const closePrices: Readonly<Float64Array> = bars.closePrices.getValues();
    const candlesticks: CandlestickData<UTCTimestamp>[] = [];

    for (let startIndex = this.firstBarIndex; startIndex < this.endBarIndex; startIndex += this.barsPerPoint) {
      const endIndex: number = Math.min(startIndex + this.barsPerPoint, this.endBarIndex);
      let high: number = highPrices[startIndex];
      let low: number = lowPrices[startIndex];

      for (let i = startIndex + 1; i < endIndex; i++) {
        if (highPrices[i] > high) high = highPrices[i];
        if (lowPrices[i] < low) low = lowPrices[i];
      }

      candlesticks.push({
        time: this.getPointTime(bars, startIndex),
        open: openPrices[startIndex],
        high,
        low,
        close: closePrices[endIndex - 1],
      });
    }

    return candlesticks;
  }

  public getLinePoints(bars: Bars, column: NumberColumn): ChartPoint[] {
    if (column.isEmpty) return [];
    const values: Readonly<Float64Array> = column.getValues();
    const points: ChartPoint[] = [];

    for (let startIndex = this.firstBarIndex; startIndex < this.endBarIndex; startIndex += this.barsPerPoint) {
      const endIndex: number = Math.min(startIndex + this.barsPerPoint, this.endBarIndex);
      const value: number | undefined = this.getMergedValue(values, startIndex, endIndex);
      if (value !== undefined) points.push({ time: this.getPointTime(bars, startIndex), value });
    }

    return points;
  }

  private getMergedValue(values: Readonly<Float64Array>, startIndex: number, endIndex: number): number | undefined {
    let highestValue: number = -Infinity;
    let lowestValue: number = Infinity;
    let lastValue: number | undefined;

    for (let i = startIndex; i < endIndex; i++) {
      const value: number = values[i];
      if (Number.isNaN(value)) continue;
      if (value > highestValue) highestValue = value;
      if (value < lowestValue) lowestValue = value;
      lastValue = value;
    }

    if (lastValue === undefined) return undefined;
    return highestValue - lastValue > lastValue - lowestValue ? highestValue : lowestValue;
  }
}
