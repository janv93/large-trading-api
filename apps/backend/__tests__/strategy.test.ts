import { describe, expect, it, jest } from '@jest/globals';
import { Bars } from '@shared';
import Example from '../src/strategies/example';
import { createBarRow, createBars } from './bar-helpers';

describe('strategy', () => {
  it('starts at the first bar and waits for a step that takes time before it goes on to the next bar', async () => {
    const bars: Bars = createBars([0, 1, 2].map((i) => createBarRow(i * 60_000, 100)));
    const strategy = new Example();
    const finishedIndices: number[] = [];

    jest.spyOn(strategy, 'stepSetSignals').mockImplementation(async () => {
      await Promise.resolve();
      finishedIndices.push(bars.index);
    });

    await strategy.setSignalsForAllBars(bars, {}, () => undefined);

    expect(finishedIndices).toEqual([0, 1, 2]);
  });
});
