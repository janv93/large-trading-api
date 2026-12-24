import { expect, it } from '@jest/globals';
import { Bars, Indicator } from '@shared';
import { stepBb } from '../../../src/patterns/indicators/bb';
import { createBar, createBars } from '../../bar-helpers';

it.each([{ period: 2 }, { period: 2.5 }])(
  'puts the bands two standard deviations around the last whole bars of a period of $period',
  ({ period }) => {
    const bars: Bars = createBars();

    [10, 20, 40].forEach((price, i) => {
      bars.add(createBar(i * 60_000, price));
      stepBb(bars, period);
    });

    expect(bars.getIndicator(Indicator.UpperBollingerBand).at(2)).toBe(50);
    expect(bars.getIndicator(Indicator.MiddleBollingerBand).at(2)).toBe(30);
    expect(bars.getIndicator(Indicator.LowerBollingerBand).at(2)).toBe(10);
  },
);
