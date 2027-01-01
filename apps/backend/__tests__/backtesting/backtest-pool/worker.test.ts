import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { BarPrices, Bars, decodeBars, encodeBars, Signal, StrategyParams } from '@shared';
import { BacktestPoolResultType, BacktestPoolTask, BacktestPoolWorkerMessage, StrategyState } from '@interfaces';
import { createBarRow, createBars } from '../../bar-helpers';
import { VARIED_TICK_PATTERNS } from '../../tick-pattern-helpers';

const BAR_PRICES: BarPrices = { open: 104, high: 110, low: 100, close: 106 };
const COMMISSION = 0.001;

async function runTaskOfSecondTicker(
  simulateTicks: boolean,
  stepSetSignals: (bars: Bars, state: StrategyState, params: StrategyParams) => void | Promise<void>,
): Promise<BacktestPoolWorkerMessage[]> {
  const bars: Bars = createBars([0, 1, 2].map((i) => ({ openTime: i * 60_000, prices: BAR_PRICES, volume: 100, fundingRate: 0 })));
  const tickers: Bars[] = [createBars([createBarRow(0, 50)]), bars];
  const strategyModulePath: string = require.resolve('../../../src/strategies/ema');
  const messages: BacktestPoolWorkerMessage[] = [];
  let sendTask!: (task: BacktestPoolTask) => Promise<void>;

  jest.doMock('worker_threads', () => ({
    workerData: {
      tickers: tickers.map((ticker) => encodeBars(ticker)),
      tickPatterns: simulateTicks ? VARIED_TICK_PATTERNS : undefined,
      strategyModulePath,
      commission: COMMISSION,
      autoParamsIncludeTradingCosts: false,
    },
    parentPort: {
      on: (_event: string, callback: typeof sendTask) => {
        sendTask = callback;
      },
      postMessage: (message: BacktestPoolWorkerMessage) => messages.push(message),
    },
  }));

  jest.isolateModules(() => {
    const strategyClass = require(strategyModulePath).default;
    jest.spyOn(strategyClass.prototype, 'stepSetSignals').mockImplementation(stepSetSignals as any);
    require('../../../src/backtesting/backtest-pool/worker');
  });

  await sendTask({ tickerIndex: 1, params: { size: 208 }, resultType: BacktestPoolResultType.Bars });
  return messages;
}

describe('backtest pool worker', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.resetModules();
  });

  it.each([
    { simulateTicks: false, seesCompletedBars: true },
    { simulateTicks: true, seesCompletedBars: false },
  ])('runs the strategy on completed bars or on ticks, with simulated ticks: $simulateTicks', async (testCase) => {
    const seenPrices: BarPrices[] = [];

    const messages: BacktestPoolWorkerMessage[] = await runTaskOfSecondTicker(testCase.simulateTicks, (bars) => {
      seenPrices.push(bars.getPrices(bars.index));
    });

    expect(messages).toHaveLength(1);
    expect(messages[0].error).toBeUndefined();
    expect(messages[0].steps).toBe(3);
    expect(seenPrices.length === 3).toBe(testCase.seesCompletedBars);
    expect(seenPrices.filter(({ close }) => close < BAR_PRICES.low || close > BAR_PRICES.high)).toEqual([]);
    expect(seenPrices.some((prices) => prices.high === BAR_PRICES.high && prices.low === BAR_PRICES.low)).toBe(testCase.seesCompletedBars);
    const bars: Bars = decodeBars(messages[0].encodedBars!);
    expect(bars.getIndices().map((i) => bars.getPrices(i))).toEqual([BAR_PRICES, BAR_PRICES, BAR_PRICES]);
  });

  it.each([false, true])('waits for a strategy that takes time before the next price, with simulated ticks: %s', async (simulateTicks) => {
    const pricesBeforeAndAfter: [number, BarPrices, number, BarPrices][] = [];

    await runTaskOfSecondTicker(simulateTicks, async (bars) => {
      const index: number = bars.index;
      const prices: BarPrices = bars.getPrices(index);
      await Promise.resolve();
      pricesBeforeAndAfter.push([index, prices, bars.index, bars.getPrices(bars.index)]);
    });

    expect([...new Set(pricesBeforeAndAfter.map(([index]) => index))]).toEqual([0, 1, 2]);
    for (const [index, prices, indexAfter, pricesAfter] of pricesBeforeAndAfter) expect([indexAfter, pricesAfter]).toEqual([index, prices]);
  });

  it('shows a strategy that its stop loss was hit, so that it can enter again', async () => {
    const messages: BacktestPoolWorkerMessage[] = await runTaskOfSecondTicker(false, (bars, _state, { size }) => {
      const isFirstBar: boolean = bars.index === 0;
      const isStoppedOut: boolean = !isFirstBar && bars.getSignals(bars.index - 1).some(({ signal }) => signal === Signal.StopLoss);
      if (!isFirstBar && !isStoppedOut) return;
      bars.addSignal({ signal: Signal.Buy, size, price: 104, positionExitTrigger: { tpSl: { takeProfit: 0.5, stopLoss: 0.02 } } });
    });

    const bars: Bars = decodeBars(messages[0].encodedBars!);
    expect(bars.getIndices().map((i) => bars.getSignals(i).map(({ signal }) => signal))).toEqual([
      [Signal.Buy],
      [Signal.StopLoss],
      [Signal.Buy],
    ]);
  });

  it.each([false, true])('sends the signals and the profit of the backtest, with simulated ticks: %s', async (simulateTicks) => {
    const messages: BacktestPoolWorkerMessage[] = await runTaskOfSecondTicker(simulateTicks, (bars, _state, { size }) => {
      const isEntered: boolean = bars.getIndices().some((i) => bars.getSignals(i).length > 0);
      if (!isEntered) bars.addSignal({ signal: Signal.Buy, size, price: 104 });
    });

    const bars: Bars = decodeBars(messages[0].encodedBars!);
    expect(bars.getSignals(0)).toEqual([{ signal: Signal.Buy, size: 208, price: 104 }]);
    expect(bars.profitsWithoutCosts.at(2)).toBeCloseTo(4);
    expect(bars.profitsWithCosts.at(2)).toBeCloseTo(4 - 208 * COMMISSION);
  });
});
