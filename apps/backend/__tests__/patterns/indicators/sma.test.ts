import { expect, it } from '@jest/globals';
import { Bars } from '@shared';
import { stepSma } from '../../../src/patterns/indicators/sma';
import { createBarRow, createBars, createPrices, getValue } from '../../bar-helpers';

it('averages the last bars once the period is full', () => {
  const bars: Bars = createBars();

  const averages: (number | undefined)[] = [10, 20, 40, 80].map((price, i) => {
    bars.add(i * 60_000, createPrices(price), 100);
    stepSma(bars, 2);
    return getValue(bars.smas.get(2)!, i);
  });

  expect(averages).toEqual([undefined, 15, 30, 60]);
});

it('corrects the average of a bar whose last ticks did not reach the indicator', () => {
  const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 20)]);
  stepSma(bars, 2);
  bars.closePrices.set(1, 40);

  bars.add(120_000, createPrices(80), 100);
  stepSma(bars, 2);
  expect([1, 2].map((i) => bars.smas.get(2)!.at(i))).toEqual([25, 60]);
});
