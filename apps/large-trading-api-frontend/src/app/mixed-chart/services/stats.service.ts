import { Injectable } from '@angular/core';
import { BacktestSignal, Bar, getBarProfit, isCloseSignal } from '@shared';
import { ChartBacktestStats } from '@interfaces';

@Injectable({ providedIn: 'root' })
export class StatsService {
  public calcStats(bars: Bar[], finalProfit: number, includeTradingCosts: boolean): ChartBacktestStats {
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
      const openSignals: BacktestSignal[] = bar.backtest.signals.filter((s: BacktestSignal) => !isCloseSignal(s.signal));
      highestProfit = Math.max(highestProfit, profit);
      investedAmount += openSignals.reduce((sum: number, s: BacktestSignal) => sum + s.size!, 0);
      numberOfTrades += openSignals.length;
      bucketDrawdown = Math.max(bucketDrawdown, highestProfit - profit);
      bucketTrades += openSignals.length;

      if ((index + 1) % bucketSize === 0 || index === bars.length - 1) {
        profitHistory.push(profit);
        drawdownHistory.push(bucketDrawdown);
        tradesHistory.push(bucketTrades);
        averageTradeProfitPercentHistory.push(this.calcAverageTradeProfitPercent(profit, investedAmount));
        bucketDrawdown = 0;
        bucketTrades = 0;
      }
    });

    return {
      profit: Number(finalProfit.toFixed(2)),
      numberOfTrades,
      averageTradeProfitPercent: Number(this.calcAverageTradeProfitPercent(finalProfit, investedAmount).toFixed(2)),
      maxDrawdown: Number(Math.max(...drawdownHistory).toFixed(2)),
      profitHistory,
      drawdownHistory,
      tradesHistory,
      averageTradeProfitPercentHistory,
    };
  }

  private calcAverageTradeProfitPercent(profit: number, investedAmount: number): number {
    return investedAmount > 0 ? (profit / investedAmount) * 100 : 0;
  }
}
