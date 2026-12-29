import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Bars, Signal, encodeBars } from '@shared';
import { AutoParamsTickerMetrics, BacktestPoolResultType, BacktestPoolTask, BacktestPoolWorkerMessage } from '@interfaces';
import AutoParams from '../../../src/backtesting/auto-params/auto-params';
import { createBarRow, createBars } from '../../bar-helpers';

const encodedTickers: Uint8Array[] = [];
const workerMessages: BacktestPoolWorkerMessage[] = [];
let runWorkerTask!: (task: BacktestPoolTask) => Promise<void>;

const steadyWinner: number[] = createCurve(1, 0.01);
const slightlyChoppyWinner: number[] = createCurve(1, 0.02);
const veryChoppyWinner: number[] = createCurve(1, 0.05);
const crashingWinner: number[] = [...createCurve(0.5, 0.01, 500), -0.9, ...createCurve(0.5, 0.01, 500), 0.9];
const steadyLoser: number[] = steadyWinner.map((x: number) => -x);
const choppyLoser: number[] = createCurve(-1, 0.05);
const breakEvenStart: number[] = createCurve(0, 0.01, 999);
const breakEven: number[] = [...breakEvenStart, -breakEvenStart.reduce((sum: number, profitChange: number) => sum + profitChange, 0)];

const profitableCurves: Record<string, number[]> = {
  'steady rise $2': createCurve(2, 0.02),
  'steady rise $1': steadyWinner,
  'accelerating rise $1': createNoise(1000).map((noiseValue: number, i: number) => i * (2 / 999000) + noiseValue * 0.01),
  'late bloomer $1': [...createCurve(0, 0.01, 500), ...createCurve(1, 0.01, 500)],
  'slow steady rise $0.50': createCurve(0.5, 0.005),
  'slightly choppy rise $1': slightlyChoppyWinner,
  'early peak then fade $0.50': [...createCurve(2, 0.01, 500), ...createCurve(-1.5, 0.01, 500)],
  'martingale, steady then one big loss, $1': [...createCurve(1.98, 0.01, 999), -0.98],
  'many small losses and one big win $1': [...createCurve(-0.1, 0.01, 999), 1.1],
  'crash and recover $1': crashingWinner,
  'very choppy rise $1': veryChoppyWinner,
};

const losingCurves: Record<string, number[]> = {
  'steady rise then crash into a loss': [...createCurve(0.99, 0.01, 999), -2],
  'choppy loss $1': choppyLoser,
  'steady loss $1': steadyLoser,
  'steady loss $10': steadyLoser.map((x: number) => x * 10),
};

const combos: Record<string, Bars[]> = {
  '4 steady winners': [steadyWinner, steadyWinner, steadyWinner, steadyWinner].map((curve: number[]) => createTicker(curve)),
  '4 steady winners and 4 tickers without trades': [
    ...[steadyWinner, steadyWinner, steadyWinner, steadyWinner].map((curve: number[]) => createTicker(curve)),
    ...Array.from({ length: 4 }, () => createTicker(Array(100).fill(0), 0)),
  ],
  '2 steady and 2 crash and recover winners': [steadyWinner, steadyWinner, crashingWinner, crashingWinner].map((curve: number[]) =>
    createTicker(curve),
  ),
  '3 steady winners and 1 loser': [steadyWinner, steadyWinner, steadyWinner, steadyLoser].map((curve: number[]) => createTicker(curve)),
  '4 steady winners and 4 break even': [
    steadyWinner,
    steadyWinner,
    steadyWinner,
    steadyWinner,
    breakEven,
    breakEven,
    breakEven,
    breakEven,
  ].map((curve: number[]) => createTicker(curve)),
  '4 very choppy winners': [veryChoppyWinner, veryChoppyWinner, veryChoppyWinner, veryChoppyWinner].map((curve: number[]) =>
    createTicker(curve),
  ),
  '1 big winner $10 and 3 losers': [steadyWinner.map((x: number) => x * 10), steadyLoser, steadyLoser, steadyLoser].map((curve: number[]) =>
    createTicker(curve),
  ),
  '2 steady winners and 2 losers': [steadyWinner, steadyWinner, steadyLoser, steadyLoser].map((curve: number[]) => createTicker(curve)),
  '3 steady winners and 1 big loser $10': [steadyWinner, steadyWinner, steadyWinner, steadyLoser.map((x: number) => x * 10)].map(
    (curve: number[]) => createTicker(curve),
  ),
  '1 steady winner and 3 losers': [steadyWinner, steadyLoser, steadyLoser, steadyLoser].map((curve: number[]) => createTicker(curve)),
  '4 losers': [steadyLoser, steadyLoser, steadyLoser, steadyLoser].map((curve: number[]) => createTicker(curve)),
};

describe('calcScore', () => {
  beforeAll(() => {
    const strategyModulePath: string = require.resolve('../../../src/strategies/example');

    jest.doMock('worker_threads', () => ({
      workerData: { tickers: encodedTickers, strategyModulePath, commission: 0, autoParamsIncludeTradingCosts: true },
      parentPort: {
        on: (_event: string, callback: typeof runWorkerTask) => {
          runWorkerTask = callback;
        },
        postMessage: (message: BacktestPoolWorkerMessage) => workerMessages.push(message),
      },
    }));

    jest.doMock('../../../src/strategies/example', () => ({
      __esModule: true,
      default: jest.fn(() => ({ setSignalsForAllBars: async () => undefined })),
    }));

    jest.doMock('../../../src/backtesting/backtester/backtester', () => ({
      __esModule: true,
      default: jest.fn(() => ({
        calcBacktestPerformanceForAllBars: () => undefined,
      })),
    }));

    jest.isolateModules(() => {
      require('../../../src/backtesting/backtest-pool/worker');
    });
  });

  it('ranks profitable curves', async () => {
    const scores: [string, number][] = [];
    for (const [name, curve] of Object.entries(profitableCurves)) scores.push([name, await scoreTickers([createTicker(curve)])]);
    const ranking: string[] = getRanking(scores);
    expect(ranking).toEqual(Object.keys(profitableCurves));
  });

  it.each(Object.entries(losingCurves))('scores the curve "%s" below 0', async (_name: string, curve: number[]) => {
    expect(await scoreTickers([createTicker(curve)])).toBeLessThan(0);
  });

  it('ranks losing curves', async () => {
    const scores: [string, number][] = [];
    for (const [name, curve] of Object.entries(losingCurves)) scores.push([name, await scoreTickers([createTicker(curve)])]);
    const ranking: string[] = getRanking(scores);
    expect(ranking).toEqual(Object.keys(losingCurves));
  });

  it('ranks combos of several tickers', async () => {
    const scores: [string, number][] = [];
    for (const [name, tickers] of Object.entries(combos)) scores.push([name, await scoreTickers(tickers)]);
    const ranking: string[] = getRanking(scores);
    expect(ranking).toEqual(Object.keys(combos));
  });

  it('is 0 without tickers', async () => {
    expect(await scoreTickers([])).toBe(0);
  });

  it('is 0 when no ticker trades', async () => {
    expect(await scoreTickers([createTicker(Array(100).fill(0), 0), createTicker(Array(100).fill(0), 0)])).toBe(0);
  });

  it('multiplies the square root of the profit by the Sharpe ratio of the profit changes', async () => {
    expect(await scoreTickers([createTicker(createCurve(2, 0.02))])).toBeCloseTo(Math.sqrt(2) * 0.1, 10);
  });

  it('ranks a steady rising curve above a choppy one with the same profit', async () => {
    expect(await scoreTickers([createTicker(steadyWinner)])).toBeGreaterThan(await scoreTickers([createTicker(veryChoppyWinner)]));
  });

  it('ranks a steady rising curve above one with a deep crash and the same profit', async () => {
    expect(await scoreTickers([createTicker(steadyWinner)])).toBeGreaterThan(await scoreTickers([createTicker(crashingWinner)]));
  });

  it('ranks a higher profit above a lower one with an equally steady curve', async () => {
    const higherWinner: number[] = createCurve(2, 0.02);
    expect(await scoreTickers([createTicker(higherWinner)])).toBeGreaterThan(await scoreTickers([createTicker(steadyWinner)]));
  });

  it('ignores bars without a profit change', async () => {
    const waitingWinner: number[] = [...Array(300).fill(0), ...steadyWinner];
    expect(await scoreTickers([createTicker(waitingWinner)])).toBeCloseTo(await scoreTickers([createTicker(steadyWinner)]), 10);
  });

  it('ignores bars whose profit changes only by a rounding error', async () => {
    const ROUNDING_ERRORS: number[] = Array.from({ length: 150 }, () => [4.44e-16, -4.44e-16]).flat();
    const winnerWithRoundingErrors: number[] = [...ROUNDING_ERRORS, ...steadyWinner];
    expect(await scoreTickers([createTicker(winnerWithRoundingErrors)])).toBeCloseTo(await scoreTickers([createTicker(steadyWinner)]), 10);
  });

  it('treats a ticker that ends with only a rounding error as profit like one without profit', async () => {
    const tickerWithRoundingError: Bars = createTicker([...Array(20).fill(0), 4.44e-16]);
    const tickerWithoutProfit: Bars = createTicker(Array(21).fill(0));
    expect(await scoreTickers([tickerWithRoundingError])).toBe(0);

    expect(await scoreTickers([createTicker(steadyWinner), tickerWithRoundingError])).toBe(
      await scoreTickers([createTicker(steadyWinner), tickerWithoutProfit]),
    );
  });

  it('is 0 for a profitable ticker whose profit changes only once', async () => {
    expect(await scoreTickers([createTicker([0.5])])).toBe(0);
  });

  it('is 0 for a profitable ticker whose profit rises in equal steps', async () => {
    const EQUAL_STEPS_STAIRCASE: number[] = Array.from({ length: 10 }, () => [0.1, 0, 0, 0, 0]).flat();
    expect(await scoreTickers([createTicker(EQUAL_STEPS_STAIRCASE)])).toBe(0);
  });

  it('is 0 for a profitable ticker whose profit rises in equal steps that have no exact decimal value', async () => {
    const EQUAL_STEPS: number[] = [0, 0.01 / 3, 0.01 / 3];
    expect(await scoreTickers([createTicker(EQUAL_STEPS)])).toBe(0);
  });

  it('is 0 for a ticker that trades but ends without profit', async () => {
    expect(await scoreTickers([createTicker(breakEven)])).toBeCloseTo(0, 10);
  });

  it('lowers the score with every profitable ticker that turns into a loser', async () => {
    const threeWinners: number = await scoreTickers([
      createTicker(steadyWinner),
      createTicker(steadyWinner),
      createTicker(steadyWinner),
      createTicker(steadyLoser),
    ]);
    const twoWinners: number = await scoreTickers([
      createTicker(steadyWinner),
      createTicker(steadyWinner),
      createTicker(steadyLoser),
      createTicker(steadyLoser),
    ]);
    expect(threeWinners).toBeGreaterThan(twoWinners);
  });

  it('ignores how choppy the curves of losing tickers are', async () => {
    const withSteadyLoser: number = await scoreTickers([createTicker(steadyWinner), createTicker(steadyWinner), createTicker(steadyLoser)]);
    const withChoppyLoser: number = await scoreTickers([createTicker(steadyWinner), createTicker(steadyWinner), createTicker(choppyLoser)]);
    expect(withSteadyLoser).toBeCloseTo(withChoppyLoser, 10);
  });

  it('weights tickers with more signals more', async () => {
    const winnerTradesMore: number = await scoreTickers([createTicker(steadyWinner, 40), createTicker(steadyLoser, 10)]);
    const loserTradesMore: number = await scoreTickers([createTicker(steadyWinner, 10), createTicker(steadyLoser, 40)]);
    expect(winnerTradesMore).toBeGreaterThan(loserTradesMore);
  });

  it('ignores entry signals with size 0 when weighting tickers', async () => {
    const tickers: Bars[] = [createTicker(steadyWinner), createTicker(breakEven, 0)];
    const scoreWithoutZeroSizeEntry: number = await scoreTickers(tickers);
    tickers[1].signals.set(0, [{ signal: Signal.Buy, price: 100, size: 0 }]);

    expect(await scoreTickers(tickers)).toBe(scoreWithoutZeroSizeEntry);
  });

  it('is negative when the losses of the losing tickers outweigh the profitable ones', async () => {
    expect(await scoreTickers([createTicker(steadyWinner), createTicker(steadyLoser), createTicker(steadyLoser)])).toBeLessThan(0);
  });

  it('ranks a larger loss below a smaller one when no ticker is profitable', async () => {
    const largeLoser: number[] = steadyLoser.map((x: number) => x * 10);
    expect(await scoreTickers([createTicker(largeLoser)])).toBeLessThan(await scoreTickers([createTicker(steadyLoser)]));
  });

  it('ranks a choppy loss above a steady one of the same size', async () => {
    expect(await scoreTickers([createTicker(choppyLoser)])).toBeGreaterThan(await scoreTickers([createTicker(steadyLoser)]));
  });

  it('ranks the same average loss lower when more tickers lose', async () => {
    const fourTimesLoser: number[] = steadyLoser.map((x: number) => x * 4);
    const twoLosers: number = await scoreTickers(
      [steadyLoser, steadyLoser, breakEven, breakEven].map((curve: number[]) => createTicker(curve)),
    );
    const oneLoser: number = await scoreTickers(
      [fourTimesLoser, breakEven, breakEven, breakEven].map((curve: number[]) => createTicker(curve)),
    );
    expect(twoLosers).toBeLessThan(oneLoser);
  });

  it('ignores how choppy the curves of profitable tickers in a losing combo are', async () => {
    const withSteadyWinner: number = await scoreTickers([createTicker(steadyWinner), createTicker(steadyLoser), createTicker(steadyLoser)]);
    const withChoppyWinner: number = await scoreTickers([
      createTicker(veryChoppyWinner),
      createTicker(steadyLoser),
      createTicker(steadyLoser),
    ]);
    expect(withSteadyWinner).toBeCloseTo(withChoppyWinner, 10);
  });

  it('scores a losing combo as the negative of its mirrored profitable combo', async () => {
    const losingCombo: number[][] = [steadyWinner, veryChoppyWinner, steadyLoser, choppyLoser, choppyLoser];
    const mirroredCombo: number[][] = losingCombo.map((curve: number[]) => curve.map((x: number) => -x));
    const losingScore: number = await scoreTickers(losingCombo.map((curve: number[]) => createTicker(curve)));
    const mirroredScore: number = await scoreTickers(mirroredCombo.map((curve: number[]) => createTicker(curve)));
    expect(losingScore).toBeLessThan(0);
    expect(losingScore).toBeCloseTo(-mirroredScore, 10);
  });
});

async function scoreTickers(tickers: Bars[]): Promise<number> {
  const tickerMetrics: AutoParamsTickerMetrics[] = [];
  for (const bars of tickers) tickerMetrics.push(await getTickerMetricsFromWorker(bars));
  return new AutoParams()['calcScore'](tickerMetrics);
}

async function getTickerMetricsFromWorker(bars: Bars): Promise<AutoParamsTickerMetrics> {
  encodedTickers[0] = encodeBars(bars);
  await runWorkerTask({ tickerIndex: 0, params: {}, resultType: BacktestPoolResultType.Metrics });
  const message: BacktestPoolWorkerMessage = workerMessages.pop()!;
  if ('error' in message) throw message.error;
  return message.metrics!;
}

function getRanking(scores: [string, number][]): string[] {
  const sortedScores: [string, number][] = [...scores].sort((a: [string, number], b: [string, number]) => b[1] - a[1]);
  return sortedScores.map(([name]) => name);
}

function createCurve(totalProfit: number, noiseSize: number, count = 1000): number[] {
  return createNoise(count).map((noiseValue: number) => totalProfit / count + noiseValue * noiseSize);
}

function createNoise(count: number): number[] {
  let seed = 123456789;

  const getRandomNumber = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const values: number[] = Array.from(
    { length: count },
    () => Math.sqrt(-2 * Math.log(getRandomNumber())) * Math.cos(2 * Math.PI * getRandomNumber()),
  );
  const average: number = values.reduce((sum: number, value: number) => sum + value, 0) / count;
  const deviation: number = Math.sqrt(values.reduce((sum: number, value: number) => sum + (value - average) ** 2, 0) / count);
  return values.map((x: number) => (x - average) / deviation);
}

function createTicker(profitChanges: number[], signalCount = 10): Bars {
  const bars: Bars = createBars(profitChanges.map((_, i) => createBarRow(i * 60_000, 100)));
  let profit = 0;

  profitChanges.forEach((profitChange: number, i: number) => {
    profit += profitChange;
    bars.profitsWithCosts.set(i, profit);
    if (i < signalCount) bars.signals.set(i, [{ signal: Signal.Buy, price: 100, size: 1 }]);
  });

  return bars;
}
