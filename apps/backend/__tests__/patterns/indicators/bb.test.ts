import { expect, it } from '@jest/globals';
import { Bars, NumberColumn } from '@shared';
import { stepBb } from '../../../src/patterns/indicators/bb';
import { createBarRow, createBars, createPrices } from '../../bar-helpers';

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

it('corrects the bands of a bar whose last ticks did not reach the indicator', () => {
  const bars: Bars = createBars([createBarRow(0, 10), createBarRow(60_000, 20)]);
  stepBb(bars, 2);
  bars.closePrices.set(1, 40);

  bars.add(120_000, createPrices(80), 100);
  stepBb(bars, 2);
  const bands: NumberColumn[] = [bars.upperBollingerBands, bars.middleBollingerBands, bars.lowerBollingerBands];
  expect(bands.map((band) => band.at(1))).toEqual([55, 25, -5]);
  expect(bands.map((band) => band.at(2))).toEqual([100, 60, 20]);
});
