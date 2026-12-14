import { Injectable } from '@angular/core';
import { BacktestSignal, Bar, getBarProfit, isCloseSignal } from '@shared';
import { ChartBacktestStats } from '@interfaces';

@Injectable({ providedIn: 'root' })
export class StatsService {
  public calcStats(bars: Bar[], finalProfit: number, includeTradingCosts: boolean): ChartBacktestStats {
    const tradesCount: number = bars.reduce((acc: number, bar: Bar) => {
      const backtestSignals: BacktestSignal[] = bar.backtest.signals;
      return acc + backtestSignals.filter((s: BacktestSignal) => !isCloseSignal(s.signal)).length;
    }, 0);

    return {
      profit: Number(finalProfit.toFixed(2)),
      numberOfTrades: tradesCount,
      maxDrawback: Number(this.calcMaxDrawback(bars, includeTradingCosts).toFixed(2)),
    };
  }

  private calcMaxDrawback(bars: Bar[], includeTradingCosts: boolean): number {
    let high: number = 0;
    let maxDrawback: number = 0;

    bars.forEach((bar: Bar) => {
      const profit: number = getBarProfit(bar, includeTradingCosts);
      high = Math.max(high, profit);
      maxDrawback = Math.max(maxDrawback, high - profit);
    });

    return maxDrawback;
  }
}
