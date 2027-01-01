import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bars } from '@shared';
import axios from 'axios';
import { readdirSync } from 'fs';
import path from 'path';
import Backtester from '../../../src/backtesting/backtester/backtester';
import LiveWorkerLifecycle from '../../../src/backtesting/live/worker-lifecycle';
import { getTickPrices } from '../../../src/backtesting/tick-simulation/tick-prices';
import Strategy from '../../../src/strategy';
import { createBars, createPrices } from '../../bar-helpers';
import { runBacktestOnTicks } from '../../strategy-helpers';
import { VARIED_TICK_PATTERNS } from '../../tick-pattern-helpers';

const STRATEGIES_FOLDER: string = path.join(__dirname, '../../../src/strategies');
const BAR_COUNT = 600;
const COMMISSION = 0.0006;
const FUNDING_RATE = 0.0001;

function createRepeatableRandom(): () => number {
  let seed = 1;

  return () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
}

function roundToPriceStep(price: number): number {
  return Number(price.toFixed(2));
}

function createMovingBars(): Bars {
  const bars: Bars = createBars();
  const random: () => number = createRepeatableRandom();
  let price = 100;
  bars.add(0, createPrices(price), 0);
  bars.fundingRates.set(0, FUNDING_RATE);

  for (let i = 1; i < BAR_COUNT; i++) {
    const open: number = price;
    const close: number = roundToPriceStep(open * (1 + 0.01 * (random() - 0.5) + 0.004 * Math.sin(i / 30)));
    const high: number = roundToPriceStep(Math.max(open, close) * (1 + 0.004 * random()));
    const low: number = roundToPriceStep(Math.min(open, close) * (1 - 0.004 * random()));
    bars.add(i * 60_000, { open, high, low, close }, 0);
    bars.fundingRates.set(i, FUNDING_RATE);
    price = close;
  }

  return bars;
}

async function createLiveBars(completedBars: Bars, strategy: Strategy): Promise<Bars> {
  const bars: Bars = createBars();
  const live = new LiveWorkerLifecycle(bars, strategy, new Backtester(), strategy.defaultParams, COMMISSION);
  await live.addCompletedBars(createBars([{ openTime: 0, prices: completedBars.getPrices(0), volume: 0, fundingRate: FUNDING_RATE }]));

  for (let i = 1; i < BAR_COUNT; i++) {
    const time: number = completedBars.openTimes.at(i);
    for (const price of getTickPrices(completedBars, i, VARIED_TICK_PATTERNS)) await live.processPriceTick({ price, time });
    live.finalizeBar(FUNDING_RATE);
  }

  return bars;
}

function getAllValues(bars: Bars): unknown {
  return {
    numbers: bars.numberColumns.filter((column) => !column.isEmpty).map((column) => [column.name, column.period, [...column.getValues()]]),
    objects: bars.objectColumns.map((column) => {
      const objects: unknown[] = column.getIndices().map((i) => [i, column.get(i)]);
      return [column.name, objects.filter(([_i, object]: any) => !Array.isArray(object) || object.length > 0)];
    }),
  };
}

describe('strategies on simulated ticks', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(readdirSync(STRATEGIES_FOLDER))('%s does exactly the same as live at the same prices', async (fileName) => {
    const createStrategy = (): Strategy => new (require(path.join(STRATEGIES_FOLDER, fileName)).default)();
    jest.spyOn(axios, 'get').mockResolvedValue({ data: { data: [{ timestamp: 0, value: 20 }] } });
    const liveBars: Bars = await createLiveBars(createMovingBars(), createStrategy());

    const bars: Bars = createMovingBars();
    const strategy: Strategy = createStrategy();
    await runBacktestOnTicks(strategy, bars, strategy.defaultParams, COMMISSION, VARIED_TICK_PATTERNS);

    expect(getAllValues(bars)).toEqual(getAllValues(liveBars));
  });
});
