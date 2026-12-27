import { expect, it } from '@jest/globals';
import { Bars } from '@shared';
import { stepSma } from '../../../src/patterns/indicators/sma';
import { createBars, createPrices, getValue } from '../../bar-helpers';

it.each([
  { period: 2, expected: [undefined, 15, 30, 60] },
  { period: 2.5, expected: [undefined, undefined, 30, 60] },
])('averages the last whole bars of a period of $period', ({ period, expected }) => {
  const bars: Bars = createBars();

  const averages: (number | undefined)[] = [10, 20, 40, 80].map((price, i) => {
    bars.add(i * 60_000, createPrices(price), 100);
    stepSma(bars, period);
    return getValue(bars.smas.get(period)!, i);
  });

  expect(averages).toEqual(expected);
});
