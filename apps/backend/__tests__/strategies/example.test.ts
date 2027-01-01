import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Bars, Signal } from '@shared';
import { createBarRow, createBars } from '../bar-helpers';
import { runStrategyOnAllBars } from '../strategy-helpers';

describe('Example strategy', () => {
  const FEAR_AND_GREED_BAR_INDEX = 810;
  const MS_PER_HOUR = 60 * 60_000;
  const FIRST_OPEN_TIME = Date.UTC(2026, 0, 1);
  const FEAR_AND_GREED_DAY = Date.UTC(2026, 1, 3);
  const get = jest.fn<(url: string, options: any) => Promise<any>>();
  let exampleClass: any;

  beforeEach(() => {
    get.mockReset();
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));

    jest.isolateModules(() => {
      exampleClass = require('../../src/strategies/example').default;
    });
  });

  afterEach(() => {
    jest.dontMock('axios');
  });

  function answerWithIndexByDay(indexByDay: [number, number][]): void {
    const data = indexByDay.map(([day, index]) => ({ timestamp: String(day / 1000), value: String(index) }));
    get.mockResolvedValue({ data: { data } });
  }

  async function getSignalsOfFearAndGreedBar(): Promise<any[]> {
    const rows = Array.from({ length: FEAR_AND_GREED_BAR_INDEX + 1 }, (_, i) => createBarRow(FIRST_OPEN_TIME + i * MS_PER_HOUR, 100));
    const bars: Bars = createBars(rows);
    await runStrategyOnAllBars(new exampleClass(), bars, { size: 10 });
    return [...bars.getSignals(FEAR_AND_GREED_BAR_INDEX)];
  }

  it.each([
    ['buys when the market is fearful on the day of the bar', 49, Signal.Buy],
    ['sells when the market is greedy on the day of the bar', 50, Signal.Sell],
  ])('%s', async (_name, index, expectedSignal) => {
    const otherIndex: number = 99 - index;

    answerWithIndexByDay([
      [FEAR_AND_GREED_DAY + 24 * MS_PER_HOUR, otherIndex],
      [FEAR_AND_GREED_DAY, index],
      [FEAR_AND_GREED_DAY - 24 * MS_PER_HOUR, otherIndex],
    ]);

    expect(await getSignalsOfFearAndGreedBar()).toEqual([{ signal: expectedSignal, size: 10, price: 100 }]);
  });

  it('neither buys nor sells when the index did not exist yet at the time of the bar', async () => {
    answerWithIndexByDay([[FEAR_AND_GREED_DAY + 24 * MS_PER_HOUR, 10]]);
    expect(await getSignalsOfFearAndGreedBar()).toEqual([]);
  });

  it('requests the whole history of the index once per backtest', async () => {
    answerWithIndexByDay([[FEAR_AND_GREED_DAY, 10]]);
    await getSignalsOfFearAndGreedBar();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('https://api.alternative.me/fng/', { params: { limit: 0 } });
  });

  it('stops the backtest when the request fails', async () => {
    get.mockRejectedValue(new Error('Request failed with status code 429'));
    await expect(getSignalsOfFearAndGreedBar()).rejects.toThrow('429');
  });
});
