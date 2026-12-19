import { readFileSync } from 'fs';
import { Bar, StrategyParams } from '@shared';
import { AutoParamsBenchmark } from '@interfaces';
import Backtester from '../backtester/backtester';
import Strategy from '../../strategy';
import { calcScore } from '@utils';

const [tickersPath, strategyModulePath, commissionText] = process.argv.slice(2);
const commission: number = Number(commissionText);

const strategyClass = require(strategyModulePath).default;

const tickers: Bar[][] = JSON.parse(readFileSync(tickersPath, 'utf-8'));
// Capture memory here — after deserialization (the dominant allocation) and before
// processing, so GC has not had a chance to deflate the value yet.
let peakMemory: number = getWorkerMemory();

process.on('message', async (combo: StrategyParams) => {
  try {
    await evaluateCombo(combo);
  } catch (err) {
    process.send!({ error: err });
  }
});

async function evaluateCombo(combo: StrategyParams): Promise<void> {
  let steps = 0;

  const reportProgress = () => {
    // batched so a long run does not flood the main thread
    if (++steps % 1000 === 0) process.send!({ steps: 1000 });
  };

  const strategyInstance: Strategy = new strategyClass();
  const backtester = new Backtester();
  strategyInstance.silent = true;
  backtester.silent = true;
  resetBars();

  for (const currentTicker of tickers) {
    await strategyInstance.setSignalsForAllBars(currentTicker, combo, reportProgress);
    await backtester.calcBacktestPerformanceForAllBars(currentTicker, commission, reportProgress);
    peakMemory = Math.max(peakMemory, getWorkerMemory());
  }

  const score: number = calcScore(tickers);
  const result: AutoParamsBenchmark = { score, params: combo };

  process.send!({ steps: steps % 1000, result, peakMemory });
}

function resetBars(): void {
  tickers.forEach((currentTicker: Bar[]) => {
    currentTicker.forEach((bar: Bar) => {
      bar.candlestickPatterns = undefined;
      bar.backtest = { signals: [] };
      bar.indicators = undefined;
      bar.chart = undefined;
    });
  });
}

function getWorkerMemory(): number {
  const { heapTotal, external } = process.memoryUsage();
  return heapTotal + external;
}
