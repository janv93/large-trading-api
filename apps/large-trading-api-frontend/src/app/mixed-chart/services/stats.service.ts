import { Injectable } from '@angular/core';
import { BacktestSignal, Bar, getBarProfit, isCloseSignal } from '@shared';
import { ChartBacktestStats } from '@interfaces';

@Injectable({ providedIn: 'root' })
export class StatsService {
  public calcStats(bars: Bar[], finalProfit: number, includeTradingCosts: boolean): ChartBacktestStats {
    const openSignals: BacktestSignal[] = bars.flatMap((bar: Bar) =>
      bar.backtest.signals.filter((s: BacktestSignal) => !isCloseSignal(s.signal)),
    );
    const investedAmount: number = openSignals.reduce((sum: number, s: BacktestSignal) => sum + s.size!, 0);
    const averageTradeProfitPercent: number = investedAmount > 0 ? (finalProfit / investedAmount) * 100 : 0;

    return {
      profit: Number(finalProfit.toFixed(2)),
      numberOfTrades: openSignals.length,
      averageTradeProfitPercent: Number(averageTradeProfitPercent.toFixed(2)),
      maxDrawdown: Number(this.calcMaxDrawdown(bars, includeTradingCosts).toFixed(2)),
    };
  }

  private calcMaxDrawdown(bars: Bar[], includeTradingCosts: boolean): number {
    let high: number = 0;
    let maxDrawdown: number = 0;

    bars.forEach((bar: Bar) => {
      const profit: number = getBarProfit(bar, includeTradingCosts);
      high = Math.max(high, profit);
      maxDrawdown = Math.max(maxDrawdown, high - profit);
    });

    return maxDrawdown;
  }
}
