import { expect, it } from '@jest/globals';
import { Bars } from '@shared';
import { stepBb } from '../../../src/patterns/indicators/bb';
import { createBars, createPrices } from '../../bar-helpers';

it('puts the bands two standard deviations around the average of the last bars', () => {
  const bars: Bars = createBars();

  [10, 20, 40].forEach((price, i) => {
    bars.add(i * 60_000, createPrices(price), 100);
    stepBb(bars, 2);
  });

  expect(bars.upperBollingerBands.at(2)).toBe(50);
  expect(bars.middleBollingerBands.at(2)).toBe(30);
  expect(bars.lowerBollingerBands.at(2)).toBe(10);
});
