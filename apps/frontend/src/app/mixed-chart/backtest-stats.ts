import { BacktestSignal, Bar, getBarProfit, isExitSignal } from '@shared';
import { ChartBacktestStats } from '@interfaces';

export function calculateBacktestStats(bars: Bar[], includeTradingCosts: boolean): ChartBacktestStats {
  const bucketSize: number = Math.max(1, Math.ceil(bars.length / 48));
  const profitHistory: number[] = [];
  const drawdownHistory: number[] = [];
  const tradesHistory: number[] = [];
  const averageTradeProfitPercentHistory: number[] = [];
  let highestProfit: number = 0;
  let investedAmount: number = 0;
  let numberOfTrades: number = 0;
  let bucketDrawdown: number = 0;
  let bucketTrades: number = 0;

  bars.forEach((bar: Bar, index: number) => {
    const profit: number = getBarProfit(bar, includeTradingCosts);
    const entrySignals: BacktestSignal[] = bar.backtest.signals.filter((signal: BacktestSignal) => !isExitSignal(signal.signal));
    highestProfit = Math.max(highestProfit, profit);
    investedAmount += entrySignals.reduce((sum: number, signal: BacktestSignal) => sum + signal.size!, 0);
    numberOfTrades += entrySignals.length;
    bucketDrawdown = Math.max(bucketDrawdown, highestProfit - profit);
    bucketTrades += entrySignals.length;

    if ((index + 1) % bucketSize === 0 || index === bars.length - 1) {
      profitHistory.push(profit);
      drawdownHistory.push(bucketDrawdown);
      tradesHistory.push(bucketTrades);
      averageTradeProfitPercentHistory.push(getAverageTradeProfitPercent(profit, investedAmount));
      bucketDrawdown = 0;
      bucketTrades = 0;
    }
  });

  const finalProfit: number = getBarProfit(bars.at(-1)!, includeTradingCosts);

  return {
    profit: Number(finalProfit.toFixed(2)),
    numberOfTrades,
    averageTradeProfitPercent: Number(getAverageTradeProfitPercent(finalProfit, investedAmount).toFixed(2)),
    maxDrawdown: Number(Math.max(...drawdownHistory).toFixed(2)),
    profitHistory,
    drawdownHistory,
    tradesHistory,
    averageTradeProfitPercentHistory,
  };
}

function getAverageTradeProfitPercent(profit: number, investedAmount: number): number {
  return investedAmount > 0 ? (profit / investedAmount) * 100 : 0;
}
