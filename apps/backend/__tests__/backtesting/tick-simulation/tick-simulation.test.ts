import { describe, expect, it } from '@jest/globals';
import { BarPrices, Bars, Signal } from '@shared';
import { StrategyState } from '@interfaces';
import { createBars, createPrices } from '../../bar-helpers';
import { runBacktestOnTicks } from '../../strategy-helpers';
import { createTickPatterns } from '../../tick-pattern-helpers';

type Step = (bars: Bars, state: StrategyState) => void | Promise<void>;

const COMPLETED_PRICES: BarPrices = { open: 100, high: 104, low: 98, close: 102.1 };
const TICK_PATTERNS = createTickPatterns((_barType) => [[50, 75, 100, 75, 50, 25, 0, 40]]);
const TICK_PRICES: number[] = [100, 101, 102.5, 104, 102.5, 101, 99.5, 98, 100.4, 102.1];

async function simulate(step: Step, commission = 0): Promise<Bars> {
  const bars: Bars = createBars();
  bars.add(0, createPrices(100), 7, 5);
  bars.add(60_000, COMPLETED_PRICES, 7, 5);
  bars.fundingRates.set(1, 0.001);
  const strategy: any = { stepSetSignals: step };
  await runBacktestOnTicks(strategy, bars, {}, commission, TICK_PATTERNS);
  return bars;
}

function getPrice(bars: Bars): number {
  return bars.closePrices.at(bars.index);
}

describe('runTicksOfBar', () => {
  it('shows the strategy only the price of the current tick, and keeps the completed bar afterwards', async () => {
    const seenPrices: BarPrices[] = [];

    const bars: Bars = await simulate((currentBars) => {
      if (currentBars.index === 1) seenPrices.push(currentBars.getPrices(1));
    });

    expect(seenPrices).toEqual(TICK_PRICES.map(createPrices));
    expect(bars.getPrices(1)).toEqual(COMPLETED_PRICES);
  });

  it('hides what is only known once a bar is completed during its ticks', async () => {
    const getValues = ({ volumes, tradeCounts, fundingRates }: Bars, i: number): number[] => {
      return [volumes, tradeCounts, fundingRates].map((column) => column.at(i));
    };

    const seenValues: number[][] = [];

    const bars: Bars = await simulate((currentBars) => {
      seenValues.push(getValues(currentBars, currentBars.index));
      if (currentBars.index === 1) expect(getValues(currentBars, 0)).toEqual([7, 5, 0]);
    });

    expect(seenValues).toEqual(seenValues.map(() => [0, 0, 0]));
    expect(getValues(bars, 1)).toEqual([7, 5, 0.001]);
  });

  it('stops running the strategy once it is done with a bar and starts again on the next bar', async () => {
    const barIndices: number[] = [];

    await simulate((bars, state) => {
      barIndices.push(bars.index);
      state.barDone = barIndices.length !== 2;
    });

    expect(barIndices).toEqual([0, 1, 1]);
  });

  it('waits for a strategy that takes time', async () => {
    let runCount = 0;

    const bars: Bars = await simulate(async (currentBars, state) => {
      const price: number = getPrice(currentBars);
      await Promise.resolve();
      expect(getPrice(currentBars)).toBe(price);
      runCount++;
      if (price < 103 || state.isEntered) return;
      currentBars.addSignal({ signal: Signal.Buy, size: 1, price });
      state.isEntered = true;
    });

    expect(runCount).toBe(1 + TICK_PRICES.length);
    expect(bars.profitsWithoutCosts.at(1)).toBeCloseTo(102.1 / 104 - 1, 10);
  });

  it('enters at the first tick that gives the signal', async () => {
    const bars: Bars = await simulate((currentBars, state) => {
      const price: number = getPrice(currentBars);
      if (price < 102) return;
      currentBars.addSignal({ signal: Signal.Buy, size: 1, price });
      state.barDone = true;
    });

    expect(bars.getSignals(1).map(({ price }) => price)).toEqual([102.5]);
    expect(bars.profitsWithoutCosts.at(1)).toBeCloseTo(102.1 / 102.5 - 1, 10);
  });

  it('finds a breakout with a pullback within the same bar', async () => {
    const bars: Bars = await simulate((currentBars, state) => {
      const price: number = getPrice(currentBars);
      if (price >= 103) state.isBrokenOut = true;
      if (!state.isBrokenOut || price > 101) return;
      currentBars.addSignal({ signal: Signal.Buy, size: 1, price });
      state.barDone = true;
    });

    expect(bars.getSignals(1).map(({ price }) => price)).toEqual([101]);
  });

  it('enters only once when several ticks give the same signal', async () => {
    const bars: Bars = await simulate((currentBars) => {
      if (currentBars.index === 1) currentBars.addSignal({ signal: Signal.Buy, size: 1, price: 104, uniqueIdentifier: 'entry' });
    });

    expect(bars.getSignals(1)).toHaveLength(1);
    expect(bars.profitsWithoutCosts.at(1)).toBeCloseTo(102.1 / 104 - 1, 10);
  });

  it('exits at a trailing stop loss that the price reaches after its high', async () => {
    const bars: Bars = await simulate((currentBars, state) => {
      const positionExitTrigger = { tSl: { stopLoss: 0.03 } };
      if (currentBars.index === 1) currentBars.addSignal({ signal: Signal.Buy, size: 1, price: 100, positionExitTrigger });
      state.barDone = true;
    });

    expect(bars.getSignals(1).map(({ signal, price }) => [signal, price])).toEqual([
      [Signal.Buy, 100],
      [Signal.StopLoss, 99.5],
    ]);
    expect(bars.profitsWithoutCosts.at(1)).toBeCloseTo(-0.005, 10);
  });

  it('charges the commission only once per entry', async () => {
    const bars: Bars = await simulate((currentBars, state) => {
      if (currentBars.index === 1) currentBars.addSignal({ signal: Signal.Buy, size: 1, price: 100 });
      state.barDone = true;
    }, 0.001);

    expect(bars.profitsWithoutCosts.at(1) - bars.profitsWithCosts.at(1)).toBeCloseTo(0.001, 10);
  });
});
