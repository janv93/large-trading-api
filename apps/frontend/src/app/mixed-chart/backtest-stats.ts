import { BacktestSignal, Bars, opensPosition } from '@shared';
import { ChartBacktestStats } from '@interfaces';
import { getBarProfit } from '@utils';

export function calculateBacktestStats(bars: Bars, includeTradingCosts: boolean): ChartBacktestStats {
  const bucketSize: number = Math.max(1, Math.ceil(bars.lengthAtIndex / 48));
  const profitHistory: number[] = [];
  const drawdownHistory: number[] = [];
  const tradesHistory: number[] = [];
  const averageTradeProfitPercentHistory: number[] = [];
  let highestProfit: number = 0;
  let investedAmount: number = 0;
  let numberOfTrades: number = 0;
  let bucketDrawdown: number = 0;
  let bucketTrades: number = 0;

  for (let index = 0; index < bars.lengthAtIndex; index++) {
    const profit: number = getBarProfit(bars, index, includeTradingCosts);
    highestProfit = Math.max(highestProfit, profit);
    bucketDrawdown = Math.max(bucketDrawdown, highestProfit - profit);

    bars.getSignals(index).forEach((signal: BacktestSignal) => {
      if (!opensPosition(signal)) return;

      investedAmount += signal.size!;
      numberOfTrades++;
      bucketTrades++;
    });

    if ((index + 1) % bucketSize === 0 || index === bars.index) {
      profitHistory.push(profit);
      drawdownHistory.push(bucketDrawdown);
      tradesHistory.push(bucketTrades);
      averageTradeProfitPercentHistory.push(getAverageTradeProfitPercent(profit, investedAmount));
      bucketDrawdown = 0;
      bucketTrades = 0;
    }
  }

  const finalProfit: number = getBarProfit(bars, bars.index, includeTradingCosts);

  return {
    profit: Number(finalProfit.toFixed(2)),
    numberOfTrades,
    averageTradeProfitPercent: Number(getAverageTradeProfitPercent(finalProfit, investedAmount).toFixed(10)),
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
