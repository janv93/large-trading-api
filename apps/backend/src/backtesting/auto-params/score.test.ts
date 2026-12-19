import { describe, expect, it } from '@jest/globals';
import { Bar, Exchange, Signal, Timeframe } from '@shared';
import { calcScore, calcTickerMetrics } from '@utils';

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

const combos: Record<string, Bar[][]> = {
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
  it('ranks profitable curves', () => {
    const scores: [string, number][] = Object.entries(profitableCurves).map(([name, curve]) => [name, scoreTickers([createTicker(curve)])]);
    const ranking: string[] = getRanking(scores);
    expect(ranking).toEqual(Object.keys(profitableCurves));
  });

  it.each(Object.entries(losingCurves))('scores the curve "%s" below 0', (_name: string, curve: number[]) => {
    expect(scoreTickers([createTicker(curve)])).toBeLessThan(0);
  });

  it('ranks losing curves', () => {
    const scores: [string, number][] = Object.entries(losingCurves).map(([name, curve]) => [name, scoreTickers([createTicker(curve)])]);
    const ranking: string[] = getRanking(scores);
    expect(ranking).toEqual(Object.keys(losingCurves));
  });

  it('ranks combos of several tickers', () => {
    const scores: [string, number][] = Object.entries(combos).map(([name, tickers]) => [name, scoreTickers(tickers)]);
    const ranking: string[] = getRanking(scores);
    expect(ranking).toEqual(Object.keys(combos));
  });

  it('is 0 without tickers', () => {
    expect(scoreTickers([])).toBe(0);
  });

  it('is 0 when no ticker trades', () => {
    expect(scoreTickers([createTicker(Array(100).fill(0), 0), createTicker(Array(100).fill(0), 0)])).toBe(0);
  });

  it('multiplies the square root of the profit by the Sharpe ratio of the profit changes', () => {
    expect(scoreTickers([createTicker(createCurve(2, 0.02))])).toBeCloseTo(Math.sqrt(2) * 0.1, 10);
  });

  it('ranks a steady rising curve above a choppy one with the same profit', () => {
    expect(scoreTickers([createTicker(steadyWinner)])).toBeGreaterThan(scoreTickers([createTicker(veryChoppyWinner)]));
  });

  it('ranks a steady rising curve above one with a deep crash and the same profit', () => {
    expect(scoreTickers([createTicker(steadyWinner)])).toBeGreaterThan(scoreTickers([createTicker(crashingWinner)]));
  });

  it('ranks a higher profit above a lower one with an equally steady curve', () => {
    const higherWinner: number[] = createCurve(2, 0.02);
    expect(scoreTickers([createTicker(higherWinner)])).toBeGreaterThan(scoreTickers([createTicker(steadyWinner)]));
  });

  it('ignores bars without a profit change', () => {
    const waitingWinner: number[] = [...Array(300).fill(0), ...steadyWinner];
    expect(scoreTickers([createTicker(waitingWinner)])).toBeCloseTo(scoreTickers([createTicker(steadyWinner)]), 10);
  });

  it('is 0 for a profitable ticker whose profit changes only once', () => {
    expect(scoreTickers([createTicker([0.5])])).toBe(0);
  });

  it('is 0 for a profitable ticker whose profit rises in equal steps', () => {
    const EQUAL_STEPS_STAIRCASE: number[] = Array.from({ length: 10 }, () => [0.1, 0, 0, 0, 0]).flat();
    expect(scoreTickers([createTicker(EQUAL_STEPS_STAIRCASE)])).toBe(0);
  });

  it('is 0 for a ticker that trades but ends without profit', () => {
    expect(scoreTickers([createTicker(breakEven)])).toBeCloseTo(0, 10);
  });

  it('lowers the score with every profitable ticker that turns into a loser', () => {
    const threeWinners: number = scoreTickers([
      createTicker(steadyWinner),
      createTicker(steadyWinner),
      createTicker(steadyWinner),
      createTicker(steadyLoser),
    ]);
    const twoWinners: number = scoreTickers([
      createTicker(steadyWinner),
      createTicker(steadyWinner),
      createTicker(steadyLoser),
      createTicker(steadyLoser),
    ]);
    expect(threeWinners).toBeGreaterThan(twoWinners);
  });

  it('ignores how choppy the curves of losing tickers are', () => {
    const withSteadyLoser: number = scoreTickers([createTicker(steadyWinner), createTicker(steadyWinner), createTicker(steadyLoser)]);
    const withChoppyLoser: number = scoreTickers([createTicker(steadyWinner), createTicker(steadyWinner), createTicker(choppyLoser)]);
    expect(withSteadyLoser).toBeCloseTo(withChoppyLoser, 10);
  });

  it('weights tickers with more signals more', () => {
    const winnerTradesMore: number = scoreTickers([createTicker(steadyWinner, 40), createTicker(steadyLoser, 10)]);
    const loserTradesMore: number = scoreTickers([createTicker(steadyWinner, 10), createTicker(steadyLoser, 40)]);
    expect(winnerTradesMore).toBeGreaterThan(loserTradesMore);
  });

  it('ignores entry signals with size 0 when weighting tickers', () => {
    const tickers: Bar[][] = [createTicker(steadyWinner), createTicker(breakEven, 0)];
    const scoreWithoutZeroSizeEntry: number = scoreTickers(tickers);
    tickers[1][0].backtest.signals.push({ signal: Signal.Buy, price: 100, size: 0 });

    expect(scoreTickers(tickers)).toBe(scoreWithoutZeroSizeEntry);
  });

  it('is negative when the losses of the losing tickers outweigh the profitable ones', () => {
    expect(scoreTickers([createTicker(steadyWinner), createTicker(steadyLoser), createTicker(steadyLoser)])).toBeLessThan(0);
  });

  it('ranks a larger loss below a smaller one when no ticker is profitable', () => {
    const largeLoser: number[] = steadyLoser.map((x: number) => x * 10);
    expect(scoreTickers([createTicker(largeLoser)])).toBeLessThan(scoreTickers([createTicker(steadyLoser)]));
  });

  it('ranks a choppy loss above a steady one of the same size', () => {
    expect(scoreTickers([createTicker(choppyLoser)])).toBeGreaterThan(scoreTickers([createTicker(steadyLoser)]));
  });

  it('ranks the same average loss lower when more tickers lose', () => {
    const fourTimesLoser: number[] = steadyLoser.map((x: number) => x * 4);
    const twoLosers: number = scoreTickers([steadyLoser, steadyLoser, breakEven, breakEven].map((curve: number[]) => createTicker(curve)));
    const oneLoser: number = scoreTickers([fourTimesLoser, breakEven, breakEven, breakEven].map((curve: number[]) => createTicker(curve)));
    expect(twoLosers).toBeLessThan(oneLoser);
  });

  it('ignores how choppy the curves of profitable tickers in a losing combo are', () => {
    const withSteadyWinner: number = scoreTickers([createTicker(steadyWinner), createTicker(steadyLoser), createTicker(steadyLoser)]);
    const withChoppyWinner: number = scoreTickers([createTicker(veryChoppyWinner), createTicker(steadyLoser), createTicker(steadyLoser)]);
    expect(withSteadyWinner).toBeCloseTo(withChoppyWinner, 10);
  });

  it('scores a losing combo as the negative of its mirrored profitable combo', () => {
    const losingCombo: number[][] = [steadyWinner, veryChoppyWinner, steadyLoser, choppyLoser, choppyLoser];
    const mirroredCombo: number[][] = losingCombo.map((curve: number[]) => curve.map((x: number) => -x));
    const losingScore: number = scoreTickers(losingCombo.map((curve: number[]) => createTicker(curve)));
    const mirroredScore: number = scoreTickers(mirroredCombo.map((curve: number[]) => createTicker(curve)));
    expect(losingScore).toBeLessThan(0);
    expect(losingScore).toBeCloseTo(-mirroredScore, 10);
  });
});

function scoreTickers(tickers: Bar[][]): number {
  return calcScore(tickers.map((bars: Bar[]) => calcTickerMetrics(bars)));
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

function createTicker(profitChanges: number[], signalCount = 10): Bar[] {
  let profit = 0;

  return profitChanges.map((profitChange: number, index: number) => {
    profit += profitChange;

    return {
      symbol: 'TEST',
      exchange: Exchange.Binance,
      timeframe: Timeframe._1Minute,
      times: { open: index * 60_000 },
      prices: { open: 100, high: 100, low: 100, close: 100 },
      volume: 0,
      fundingRate: 0,
      backtest: { profitWithCosts: profit, signals: index < signalCount ? [{ signal: Signal.Buy, price: 100, size: 1 }] : [] },
    };
  });
}
