import { BacktestSignal, Bar, Exchange, PeriodValue, Signal, Timeframe } from './interfaces';

export function getExchangeTimeframes(exchange: Exchange): Timeframe[] {
  const unsupportedTimeframes: Timeframe[] = getUnsupportedTimeframes(exchange);
  return Object.values(Timeframe).filter((timeframe: Timeframe) => !unsupportedTimeframes.includes(timeframe));
}

function getUnsupportedTimeframes(exchange: Exchange): Timeframe[] {
  switch (exchange) {
    case Exchange.Alpaca:
      return [Timeframe._3Days];
    case Exchange.Binance:
      return [Timeframe._3Months, Timeframe._6Months];
    case Exchange.Kucoin:
      return [Timeframe._6Hours, Timeframe._3Days, Timeframe._1Month, Timeframe._3Months, Timeframe._6Months];
  }
}

export function getBarProfit(bar: Bar, includeCosts: boolean): number {
  return (includeCosts ? bar.backtest.profitWithCosts : bar.backtest.profitWithoutCosts) ?? 0;
}

export function getTickerKey(bar: Bar): string {
  return [bar.exchange, bar.symbol, bar.feed].join(':');
}

export function findBarIndex(bars: Bar[], openTime: number): number {
  let lowIndex: number = 0;
  let highIndex: number = bars.length - 1;

  while (lowIndex <= highIndex) {
    const middleIndex: number = Math.floor((lowIndex + highIndex) / 2);
    const middleOpenTime: number = bars[middleIndex].times.open;
    if (middleOpenTime === openTime) return middleIndex;

    if (middleOpenTime < openTime) {
      lowIndex = middleIndex + 1;
    } else {
      highIndex = middleIndex - 1;
    }
  }

  return -1;
}

export function getPeriodValue(periodValues: PeriodValue[] | undefined, period: number): number | undefined {
  return periodValues?.find((periodValue: PeriodValue) => periodValue.period === period)?.value;
}

export function isExitSignal(signal: Signal): boolean {
  return [Signal.ExitAll, Signal.Exit, Signal.Liquidation, Signal.TakeProfit, Signal.StopLoss].includes(signal);
}

export function opensPosition(backtestSignal: BacktestSignal): boolean {
  return !isExitSignal(backtestSignal.signal) && backtestSignal.size !== 0;
}
