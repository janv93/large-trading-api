import { expect, it } from '@jest/globals';
import { Bars } from '@shared';
import { stepSma } from '../../../src/patterns/indicators/sma';
import { createBars, createPrices, getValue } from '../../bar-helpers';

it('averages the last bars once the period is full', () => {
  const bars: Bars = createBars();

  const averages: (number | undefined)[] = [10, 20, 40, 80].map((price, i) => {
    bars.add(i * 60_000, createPrices(price), 100);
    stepSma(bars, 2);
    return getValue(bars.smas.get(2)!, i);
  });

  expect(averages).toEqual([undefined, 15, 30, 60]);
});
