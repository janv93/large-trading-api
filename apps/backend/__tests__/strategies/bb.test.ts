import { describe, expect, it } from '@jest/globals';
import { Bars, Signal } from '@shared';
import Bb from '../../src/strategies/bb';
import { createBarRow, createBars } from '../bar-helpers';

describe('Bollinger Band strategy', () => {
  it.each([
    { previousClose: 496.5, close: 501.5, expectedSignals: [] },
    { previousClose: 496.5, close: 501.51, expectedSignals: [Signal.Sell] },
    { previousClose: 503.5, close: 498.5, expectedSignals: [] },
    { previousClose: 503.5, close: 498.49, expectedSignals: [Signal.Buy] },
  ])('signals only beyond the threshold at a close of $close', ({ previousClose, close, expectedSignals }) => {
    const PERIOD = 10;

    const prices: number[] = [...Array(PERIOD - 1).fill(previousClose), close];
    const bars: Bars = createBars(prices.map((price, i) => createBarRow(i * 60_000, price)));

    new Bb().stepSetSignals(bars, {}, { period: PERIOD });
    expect(bars.getSignals(bars.index).map((s) => s.signal)).toEqual(expectedSignals);
  });
});
