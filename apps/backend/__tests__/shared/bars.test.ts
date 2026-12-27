import { describe, expect, it } from '@jest/globals';
import { BacktestSignal, Bars, NumberColumn, Signal, decodeBars, encodeBars } from '@shared';
import { createBarRow, createBars, createPrices, getOpenTimes, getRows, getValue } from '../bar-helpers';

describe('bars', () => {
  it('goes through all bars from the first to the last one', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);
    const visitedPrices: number[] = [];
    bars.restart();
    while (bars.next()) visitedPrices.push(bars.closePrices.at(bars.index));

    expect(visitedPrices).toEqual([10, 11, 12]);
    expect(bars.next()).toBe(false);
    expect(bars.index).toBe(2);
  });

  it('does not allow reading a value of a later bar', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);
    bars.signals.set(2, [{ signal: Signal.Buy, price: 12, size: 1 }]);
    bars.restart();
    expect(() => bars.closePrices.at(0)).toThrow(new RangeError('closePrices cannot be read for bar 0 at bar -1'));
    bars.next();
    bars.next();

    expect(bars.closePrices.at(1)).toBe(11);
    expect(bars.closePrices.has(2)).toBe(false);
    expect(() => bars.closePrices.at(2)).toThrow(new RangeError('closePrices cannot be read for bar 2 at bar 1'));
    expect(() => bars.closePrices.slice(0, 3)).toThrow(new RangeError('closePrices cannot be read for bar 2 at bar 1'));
    expect(() => bars.getPrices(2)).toThrow(RangeError);
    expect(() => createBars().addFrom(bars, 2)).toThrow(RangeError);
    expect(() => bars.getSignals(2)).toThrow(new RangeError('signals cannot be read for bar 2 at bar 1'));
  });

  it('adds a bar of other bars with its trade count and funding rate, but without its signals', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    const signals: BacktestSignal[] = [{ signal: Signal.Buy, price: 12, size: 1 }];
    const barRow: any = { ...createBarRow(120_000, 12), tradeCount: 0, fundingRate: 0.01 };
    const otherBars: Bars = createBars([createBarRow(60_000, 11), { ...barRow, signals }]);

    bars.addFrom(otherBars, 1);
    bars.addFrom(otherBars, 0);

    expect(getRows(bars)).toEqual([createBarRow(0, 10), barRow, createBarRow(60_000, 11)]);
    expect(bars.tradeCounts.has(1)).toBe(true);
    expect(bars.tradeCounts.has(2)).toBe(false);
    expect(bars.getSignals(1)).toEqual([]);
  });

  it('appends bars with everything that belongs to them', () => {
    const firstBars: Bars = createBars([createBarRow(60_000, 11), { ...createBarRow(0, 10), tradeCount: 3 }]);
    const lastBars: Bars = createBars([{ ...createBarRow(60_000, 12), fundingRate: 0.01 }]);
    firstBars.emas.getOrAdd(5).set(1, 1.5);
    lastBars.signals.set(0, [{ signal: Signal.Buy, price: 12, size: 1 }]);
    const bars: Bars = createBars();
    bars.append(firstBars);
    bars.append(createBars());
    bars.append(lastBars);

    expect(getRows(bars)).toEqual([...getRows(firstBars), ...getRows(lastBars)]);
    expect(bars.getIndices().map((i) => getValue(bars.emas.get(5)!, i))).toEqual([undefined, 1.5, undefined]);
    expect(bars.getIndices().map((i) => bars.getSignals(i).length)).toEqual([0, 0, 1]);
  });

  it('shows only the bars up to the current one', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);
    bars.restart();
    expect(bars.lengthAtIndex).toBe(0);
    bars.next();
    bars.next();

    expect(bars.lengthAtIndex).toBe(2);
    expect(bars.getIndices()).toEqual([0, 1]);
    expect([...bars.closePrices.getValues()]).toEqual([10, 11]);
    expect(getRows(decodeBars(encodeBars(bars)))).toEqual([createBarRow(0, 10), createBarRow(60_000, 11)]);
    expect(bars.next()).toBe(true);
    expect(bars.lengthAtIndex).toBe(3);
  });

  it('does not allow setting anything for a later bar', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11)]);
    bars.restart();
    bars.next();

    expect(() => bars.closePrices.set(1, 5)).toThrow(new RangeError('closePrices cannot be set for bar 1 at bar 0'));
    expect(() => bars.signals.set(1, [])).toThrow(new RangeError('signals cannot be set for bar 1 at bar 0'));
  });

  it('sorts its bars by time and keeps the last of repeated bars', () => {
    const bars: Bars = createBars([
      createBarRow(120_000, 12),
      createBarRow(0, 10),
      createBarRow(60_000, 11),
      createBarRow(0, 20),
      createBarRow(120_000, 22),
    ]);

    const sortedBars: Bars = bars.getSortedUniqueBars();

    expect(getRows(sortedBars)).toEqual([createBarRow(0, 20), createBarRow(60_000, 11), createBarRow(120_000, 22)]);
    expect([sortedBars.exchange, sortedBars.symbol, sortedBars.timeframe]).toEqual([bars.exchange, bars.symbol, bars.timeframe]);
    expect(createBars().getSortedUniqueBars().lengthAtIndex).toBe(0);
  });

  it('does not allow reading a missing value', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);
    const emas: NumberColumn = bars.emas.getOrAdd(2);
    expect(() => emas.at(1)).toThrow(new RangeError('emas cannot be read for bar 1 at bar 2'));
    emas.set(1, 0);

    expect([emas.has(0), emas.has(1), emas.has(2)]).toEqual([false, true, false]);
    expect(emas.at(1)).toBe(0);
    expect(() => emas.slice(0, 2)).toThrow(new RangeError('emas cannot be read for bar 0 at bar 2'));
    expect(() => bars.closePrices.at(-1)).toThrow(new RangeError('closePrices cannot be read for bar -1 at bar 2'));
  });

  it('keeps the values of every period of an indicator separately', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    bars.emas.getOrAdd(5).set(0, 1);
    bars.emas.getOrAdd(10).set(0, 2);
    bars.smas.getOrAdd(5).set(0, 3);

    expect(bars.emas.get(5)!.at(0)).toBe(1);
    expect(bars.emas.get(10)!.at(0)).toBe(2);
    expect(bars.smas.get(5)!.at(0)).toBe(3);
  });

  it('returns the same column of a period every time and keeps a missing period missing', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    const emas: NumberColumn = bars.emas.getOrAdd(20);

    expect(bars.emas.getOrAdd(20)).toBe(emas);
    expect(bars.emas.get(20)).toBe(emas);
    expect(bars.emas.get(10)).toBeUndefined();
    expect(bars.smas.get(20)).toBeUndefined();
  });

  it('does not accept an unknown number column', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);

    expect(() => bars.getOrAddNumberColumn('emas')).toThrow('Bars have no number column emas');
    expect(() => bars.getOrAddNumberColumn('volumes', 20)).toThrow('Bars have no number column volumes');
  });

  it('lists every column, so that each one is copied and sent', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    const periodColumns: NumberColumn[] = [bars.emas.getOrAdd(5), bars.emas.getOrAdd(10), bars.smas.getOrAdd(5)];
    const columnsWithoutPeriod: NumberColumn[] = Object.values(bars).filter((value) => value instanceof NumberColumn);
    columnsWithoutPeriod.forEach((column) => expect((bars as any)[column.name]).toBe(column));

    expect(new Set(bars.numberColumns)).toEqual(new Set([...columnsWithoutPeriod, ...periodColumns]));
    expect(bars.numberColumns).toHaveLength(columnsWithoutPeriod.length + periodColumns.length);
  });

  it('keeps every bar while it grows and leaves out unknown trade counts', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ ...createBarRow(i * 60_000, i), tradeCount: i % 2 ? i : undefined }));
    const bars: Bars = createBars(rows);

    expect(getRows(bars)).toEqual(rows);
    expect(bars.tradeCounts.has(0)).toBe(false);
  });

  it('adds signals to the current bar', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11)]);
    const BUY = { signal: Signal.Buy, price: 10, size: 1 };
    const SELL = { signal: Signal.Sell, price: 10, size: 2 };
    bars.restart();
    bars.next();
    bars.addSignal(BUY);
    bars.addSignal(SELL);
    bars.next();

    expect(bars.getSignals(0)).toEqual([BUY, SELL]);
    expect(bars.getSignals(1)).toEqual([]);
  });

  it('returns the bars with an object in order of time and only up to the current one', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);
    bars.signals.set(2, [{ signal: Signal.Sell, price: 12, size: 1 }]);
    bars.signals.set(0, [{ signal: Signal.Buy, price: 10, size: 1 }]);
    expect(bars.signals.getIndices()).toEqual([0, 2]);

    bars.restart();
    bars.next();
    expect(bars.signals.getIndices()).toEqual([0]);
  });

  it('returns the newest bars with everything that belongs to them', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);
    const BUY = { signal: Signal.Buy, price: 11, size: 1 };
    bars.signals.set(1, [BUY]);
    bars.emas.getOrAdd(2).set(2, 5);
    const newestBars: Bars = bars.getNewestBars(2);

    expect(getRows(newestBars)).toEqual(getRows(bars).slice(1));
    expect(newestBars.getSignals(0)).toEqual([BUY]);
    expect(newestBars.getIndices().map((i) => getValue(newestBars.emas.get(2)!, i))).toEqual([undefined, 5]);
    expect(bars.getNewestBars(3)).toBe(bars);
  });

  it('returns the bars since a start time and copies them only when older bars exist', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(120_000, 12)]);

    expect(getRows(bars.getBarsSince(60_000))).toEqual(getRows(bars).slice(1));
    expect(getRows(bars.getBarsSince(60_001))).toEqual(getRows(bars).slice(2));
    expect(bars.getBarsSince(120_001).lengthAtIndex).toBe(0);
    expect(bars.getBarsSince(0)).toBe(bars);
    expect(createBars().getBarsSince(0).lengthAtIndex).toBe(0);
  });

  it('merges changed and new bars without changing the previous bars', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(180_000, 13)]);
    const changedBars: Bars = createBars([createBarRow(60_000, 20), createBarRow(240_000, 30), createBarRow(300_000, 31)]);
    changedBars.profitsWithCosts.set(0, 7);
    const mergedBars: Bars = bars.merge(changedBars);

    expect(getOpenTimes(mergedBars)).toEqual([0, 60_000, 180_000, 240_000, 300_000]);
    expect(mergedBars.closePrices.slice(0, 5)).toEqual([10, 20, 13, 30, 31]);
    expect(mergedBars.profitsWithCosts.at(1)).toBe(7);
    expect(mergedBars.profitsWithCosts.has(0)).toBe(false);
    expect(bars.closePrices.slice(0, 3)).toEqual([10, 11, 13]);
  });

  it('updates its bars in place with changed and new bars', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11), createBarRow(180_000, 13)]);
    const changedBars: Bars = createBars([createBarRow(60_000, 20), createBarRow(240_000, 30)]);
    changedBars.rsis.set(1, 50);
    bars.update(changedBars);

    expect(getOpenTimes(bars)).toEqual([0, 60_000, 180_000, 240_000]);
    expect(bars.closePrices.slice(0, 4)).toEqual([10, 20, 13, 30]);
    expect(bars.rsis.has(1)).toBe(false);
    expect(bars.rsis.at(3)).toBe(50);
    expect(bars.index).toBe(3);
  });

  it('takes only as much memory as its bars need after an update', () => {
    const bars: Bars = createBars(Array.from({ length: 1000 }, (_, i) => createBarRow(i, 10))).select(
      Array.from({ length: 999 }, (_, i) => i),
    );
    bars.update(createBars([createBarRow(2000, 10)]));

    expect(bars.closePrices.getValues().buffer.byteLength).toBe(1000 * Float64Array.BYTES_PER_ELEMENT);
  });

  it('reports every changed bar to all callbacks', () => {
    const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 11)]);
    const reportedIndices: Set<number>[] = [new Set(), new Set()];
    reportedIndices.forEach((indices) => bars.addChangeCallback((index) => indices.add(index)));

    const expectReported = (expectedIndices: number[]): void => {
      expect(reportedIndices.map((indices) => [...indices])).toEqual([expectedIndices, expectedIndices]);
      reportedIndices.forEach((indices) => indices.clear());
    };

    bars.closePrices.set(0, 10);
    expectReported([]);
    bars.closePrices.set(0, 12);
    expectReported([0]);
    bars.addSignal({ signal: Signal.Buy, price: 11, size: 1 });
    expectReported([1]);
    bars.add(120_000, createPrices(13), 100);
    expectReported([2]);
    bars.update(createBars([createBarRow(60_000, 14), createBarRow(180_000, 15)]));
    expectReported([1, 3]);
  });

  it('reports a change after the new value is set', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    const reportedPrices: number[] = [];
    bars.addChangeCallback((index) => reportedPrices.push(bars.closePrices.at(index)));
    bars.closePrices.set(0, 12);
    expect(reportedPrices).toEqual([12]);
  });

  it('reports no more changes to a deleted callback', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    const reports: string[] = [];
    const deletedCallback = (index: number): number => reports.push(`deleted ${index}`);
    const keptCallback = (index: number): number => reports.push(`kept ${index}`);
    bars.addChangeCallback(deletedCallback);
    bars.addChangeCallback(keptCallback);
    bars.deleteChangeCallback(deletedCallback);
    bars.closePrices.set(0, 12);
    expect(reports).toEqual(['kept 0']);
  });

  it('finds every bar that changed in any value', () => {
    const previousBars: Bars = createBars([0, 1, 2, 3, 4].map((i) => createBarRow(i * 60_000, 10)));
    const bars: Bars = previousBars.select(previousBars.getIndices());
    expect(bars.getChangedIndices(previousBars)).toEqual([]);

    bars.add(300_000, createPrices(10), 100);
    bars.signals.set(4, [{ signal: Signal.Buy, price: 10, size: 1 }]);
    bars.setPrices(3, createPrices(11));
    bars.rsis.set(1, 50);

    expect(bars.getChangedIndices(previousBars)).toEqual([1, 3, 4, 5]);
  });

  it('keeps an indicator without values empty when it looks for changes', () => {
    const bars: Bars = createBars([createBarRow(0, 10)]);
    const emas: NumberColumn = bars.emas.getOrAdd(80);

    expect(bars.getChangedIndices(createBars([createBarRow(0, 10)]))).toEqual([]);
    expect(emas.isEmpty).toBe(true);
  });

  it('finds no change in objects that are only copies', () => {
    const createBarsWithSignal = (): Bars =>
      createBars([{ ...createBarRow(0, 10), signals: [{ signal: Signal.Buy, price: 10, size: 1 }] }]);

    expect(createBarsWithSignal().getChangedIndices(createBarsWithSignal())).toEqual([]);
  });
});
