import { BarPrices, Bars, NumberColumn } from '@shared';
import { TickPatterns } from '@interfaces';
import BacktestStepper from '../backtest-stepper';
import { getTickPrices } from './tick-prices';

export async function runTicksOfBar(bars: Bars, tickPatterns: TickPatterns, backtestStepper: BacktestStepper): Promise<void> {
  const i: number = bars.index;
  const { volumes, tradeCounts, fundingRates }: Bars = bars;
  const columnsKnownAfterBar: NumberColumn[] = [volumes, tradeCounts, fundingRates].filter((column) => column.has(i));
  const completedBarValues: number[] = columnsKnownAfterBar.map((column) => column.at(i));
  const completedBarPrices: BarPrices = bars.getPrices(i);
  const tickPrices: number[] = getTickPrices(bars, i, tickPatterns);

  for (const column of columnsKnownAfterBar) column.set(i, 0);
  backtestStepper.startTicksOfBar();

  for (const price of tickPrices) {
    bars.setPrices(i, { open: price, high: price, low: price, close: price });
    const step: void | Promise<void> = backtestStepper.stepTick();
    if (step) await step;
  }

  bars.setPrices(i, completedBarPrices);
  columnsKnownAfterBar.forEach((column, columnIndex) => column.set(i, completedBarValues[columnIndex]));
}
