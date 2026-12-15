import { ChartBacktestStats, ChartSparkBar, ChartSparkline, ChartStatsCharts } from '@interfaces';

const chartWidth: number = 100;
const chartHeight: number = 20;

export function createStatsCharts(stats: ChartBacktestStats): ChartStatsCharts {
  return {
    profitLine: createSparkline(stats.profitHistory),
    drawdownArea: createUnderwaterArea(stats.drawdownHistory),
    tradesBars: createSparkBars(stats.tradesHistory),
    averageTradeProfitLine: createSparkline(stats.averageTradeProfitPercentHistory),
  };
}

function createSparkline(values: number[]): ChartSparkline {
  const lowestValue: number = Math.min(0, ...values);
  const highestValue: number = Math.max(0, ...values);
  const range: number = highestValue - lowestValue;
  const toY = (value: number): number => (range === 0 ? chartHeight / 2 : chartHeight - ((value - lowestValue) / range) * chartHeight);
  const points: string = values.map((value: number, index: number) => `${toX(index, values.length)},${toY(value)}`).join(' ');
  return { points, zeroY: toY(0) };
}

function createUnderwaterArea(values: number[]): string {
  const highestValue: number = Math.max(...values);
  const toY = (value: number): number => (highestValue > 0 ? (value / highestValue) * chartHeight : 0);
  const points: string[] = values.map((value: number, index: number) => `${toX(index, values.length)},${toY(value)}`);
  return ['0,0', ...points, `${chartWidth},0`].join(' ');
}

function createSparkBars(values: number[]): ChartSparkBar[] {
  const highestValue: number = Math.max(...values);
  const slotWidth: number = chartWidth / values.length;

  return values.map((value: number, index: number) => {
    const height: number = highestValue > 0 ? (value / highestValue) * chartHeight : 0;
    return { x: index * slotWidth, y: chartHeight - height, width: slotWidth * 0.7, height };
  });
}

function toX(index: number, count: number): number {
  return count > 1 ? (index / (count - 1)) * chartWidth : chartWidth / 2;
}
