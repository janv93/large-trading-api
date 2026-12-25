import { describe, expect, it } from '@jest/globals';
import { Bars, Indicator, Signal, decodeBars, encodeBars } from '@shared';
import { createBar, createBars, createPrices, getOpenTimes, getRows, getValue } from '../bar-helpers';

describe('bars', () => {
  it('goes through all bars from the first to the last one', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);
    const visitedPrices: number[] = [];
    bars.restart();
    while (bars.next()) visitedPrices.push(bars.closePrices.at(bars.index));

    expect(visitedPrices).toEqual([10, 11, 12]);
    expect(bars.next()).toBe(false);
    expect(bars.index).toBe(2);
  });

  it('does not allow reading a value of a later bar', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);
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
    expect(() => bars.getBar(2)).toThrow(RangeError);
    expect(() => bars.getSignals(2)).toThrow(new RangeError('signals cannot be read for bar 2 at bar 1'));
  });

  it('shows only the bars up to the current one', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);
    bars.restart();
    expect(bars.count).toBe(0);
    bars.next();
    bars.next();

    expect(bars.count).toBe(2);
    expect(bars.getIndices()).toEqual([0, 1]);
    expect([...bars.closePrices.getValues()]).toEqual([10, 11]);
    expect(getRows(decodeBars(encodeBars(bars)))).toEqual([createBar(0, 10), createBar(60_000, 11)]);
    expect(bars.next()).toBe(true);
    expect(bars.count).toBe(3);
  });

  it('does not allow setting anything for a later bar', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11)]);
    bars.restart();
    bars.next();

    expect(() => bars.closePrices.set(1, 5)).toThrow(new RangeError('closePrices cannot be set for bar 1 at bar 0'));
    expect(() => bars.signals.set(1, [])).toThrow(new RangeError('signals cannot be set for bar 1 at bar 0'));
  });

  it('sorts its bars by time and keeps the last of repeated bars', () => {
    const bars: Bars = createBars([
      createBar(120_000, 12),
      createBar(0, 10),
      createBar(60_000, 11),
      createBar(0, 20),
      createBar(120_000, 22),
    ]);

    const sortedBars: Bars = bars.getSortedUniqueBars();

    expect(getRows(sortedBars)).toEqual([createBar(0, 20), createBar(60_000, 11), createBar(120_000, 22)]);
    expect([sortedBars.exchange, sortedBars.symbol, sortedBars.timeframe]).toEqual([bars.exchange, bars.symbol, bars.timeframe]);
    expect(createBars().getSortedUniqueBars().count).toBe(0);
  });

  it('does not allow reading a missing value', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);
    const ema = bars.getIndicator(Indicator.Ema, 2);
    expect(() => ema.at(1)).toThrow(new RangeError('EMA cannot be read for bar 1 at bar 2'));
    ema.set(1, 0);

    expect([ema.has(0), ema.has(1), ema.has(2)]).toEqual([false, true, false]);
    expect(ema.at(1)).toBe(0);
    expect(() => ema.slice(0, 2)).toThrow(new RangeError('EMA cannot be read for bar 0 at bar 2'));
    expect(() => bars.closePrices.at(-1)).toThrow(new RangeError('closePrices cannot be read for bar -1 at bar 2'));
  });

  it('keeps the values of every period of an indicator separately', () => {
    const bars: Bars = createBars([createBar(0, 10)]);
    bars.getIndicator(Indicator.Ema, 5).set(0, 1);
    bars.getIndicator(Indicator.Ema, 10).set(0, 2);
    bars.getIndicator(Indicator.Sma, 5).set(0, 3);

    expect(bars.getIndicator(Indicator.Ema, 5).at(0)).toBe(1);
    expect(bars.getIndicator(Indicator.Ema, 10).at(0)).toBe(2);
    expect(bars.getIndicator(Indicator.Sma, 5).at(0)).toBe(3);
  });

  it('does not accept an indicator with the name of a bar property', () => {
    const bars: Bars = createBars([createBar(0, 10)]);

    expect(() => bars.getIndicator('volumes', 20)).toThrow('An indicator cannot have the name volumes of a bar property');
  });

  it('keeps every bar while it grows and leaves out unknown trade counts', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ ...createBar(i * 60_000, i), tradeCount: i % 2 ? i : undefined }));
    const bars: Bars = createBars(rows);

    expect(getRows(bars)).toEqual(rows);
    expect(bars.tradeCounts.has(0)).toBe(false);
  });

  it('adds signals to the current bar', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11)]);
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
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);
    bars.signals.set(2, [{ signal: Signal.Sell, price: 12, size: 1 }]);
    bars.signals.set(0, [{ signal: Signal.Buy, price: 10, size: 1 }]);
    expect(bars.signals.getIndices()).toEqual([0, 2]);

    bars.restart();
    bars.next();
    expect(bars.signals.getIndices()).toEqual([0]);
  });

  it('returns the newest bars with everything that belongs to them', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);
    const BUY = { signal: Signal.Buy, price: 11, size: 1 };
    bars.signals.set(1, [BUY]);
    bars.getIndicator(Indicator.Ema, 2).set(2, 5);
    const newestBars: Bars = bars.getNewestBars(2);

    expect(getRows(newestBars)).toEqual(getRows(bars).slice(1));
    expect(newestBars.getSignals(0)).toEqual([BUY]);
    expect(newestBars.getIndices().map((i) => getValue(newestBars.getIndicator(Indicator.Ema, 2), i))).toEqual([undefined, 5]);
    expect(bars.getNewestBars(3)).toBe(bars);
  });

  it('returns the bars since a start time and copies them only when older bars exist', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(120_000, 12)]);

    expect(getRows(bars.getBarsSince(60_000))).toEqual(getRows(bars).slice(1));
    expect(getRows(bars.getBarsSince(60_001))).toEqual(getRows(bars).slice(2));
    expect(bars.getBarsSince(120_001).count).toBe(0);
    expect(bars.getBarsSince(0)).toBe(bars);
    expect(createBars().getBarsSince(0).count).toBe(0);
  });

  it('merges changed and new bars without changing the previous bars', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(180_000, 13)]);
    const changedBars: Bars = createBars([createBar(60_000, 20), createBar(240_000, 30), createBar(300_000, 31)]);
    changedBars.profitsWithCosts.set(0, 7);
    const mergedBars: Bars = bars.merge(changedBars);

    expect(getOpenTimes(mergedBars)).toEqual([0, 60_000, 180_000, 240_000, 300_000]);
    expect(mergedBars.closePrices.slice(0, 5)).toEqual([10, 20, 13, 30, 31]);
    expect(mergedBars.profitsWithCosts.at(1)).toBe(7);
    expect(mergedBars.profitsWithCosts.has(0)).toBe(false);
    expect(bars.closePrices.slice(0, 3)).toEqual([10, 11, 13]);
  });

  it('updates its bars in place with changed and new bars', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11), createBar(180_000, 13)]);
    const changedBars: Bars = createBars([createBar(60_000, 20), createBar(240_000, 30)]);
    changedBars.getIndicator(Indicator.Rsi).set(1, 50);
    bars.update(changedBars);

    expect(getOpenTimes(bars)).toEqual([0, 60_000, 180_000, 240_000]);
    expect(bars.closePrices.slice(0, 4)).toEqual([10, 20, 13, 30]);
    expect(bars.getIndicator(Indicator.Rsi).has(1)).toBe(false);
    expect(bars.getIndicator(Indicator.Rsi).at(3)).toBe(50);
    expect(bars.index).toBe(3);
  });

  it('takes only as much memory as its bars need after an update', () => {
    const bars: Bars = createBars(Array.from({ length: 1000 }, (_, i) => createBar(i, 10))).select(
      Array.from({ length: 999 }, (_, i) => i),
    );
    bars.update(createBars([createBar(2000, 10)]));

    expect(bars.closePrices.getValues().buffer.byteLength).toBe(1000 * Float64Array.BYTES_PER_ELEMENT);
  });

  it('reports every changed bar to all callbacks', () => {
    const bars: Bars = createBars([createBar(0, 10), createBar(60_000, 11)]);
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
    bars.add(createBar(120_000, 13));
    expectReported([2]);
    bars.update(createBars([createBar(60_000, 14), createBar(180_000, 15)]));
    expectReported([1, 3]);
  });

  it('reports a change after the new value is set', () => {
    const bars: Bars = createBars([createBar(0, 10)]);
    const reportedPrices: number[] = [];
    bars.addChangeCallback((index) => reportedPrices.push(bars.closePrices.at(index)));
    bars.closePrices.set(0, 12);
    expect(reportedPrices).toEqual([12]);
  });

  it('reports no more changes to a deleted callback', () => {
    const bars: Bars = createBars([createBar(0, 10)]);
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
    const previousBars: Bars = createBars([0, 1, 2, 3, 4].map((i) => createBar(i * 60_000, 10)));
    const bars: Bars = previousBars.select(previousBars.getIndices());
    expect(bars.getChangedIndices(previousBars)).toEqual([]);

    bars.add(createBar(300_000, 10));
    bars.signals.set(4, [{ signal: Signal.Buy, price: 10, size: 1 }]);
    bars.setPrices(3, createPrices(11));
    bars.getIndicator(Indicator.Rsi).set(1, 50);

    expect(bars.getChangedIndices(previousBars)).toEqual([1, 3, 4, 5]);
  });

  it('keeps an indicator without values empty when it looks for changes', () => {
    const bars: Bars = createBars([createBar(0, 10)]);
    const ema = bars.getIndicator(Indicator.Ema, 80);

    expect(bars.getChangedIndices(createBars([createBar(0, 10)]))).toEqual([]);
    expect(ema.isEmpty).toBe(true);
  });

  it('finds no change in objects that are only copies', () => {
    const createBarsWithSignal = (): Bars => createBars([{ ...createBar(0, 10), signals: [{ signal: Signal.Buy, price: 10, size: 1 }] }]);

    expect(createBarsWithSignal().getChangedIndices(createBarsWithSignal())).toEqual([]);
  });
});
