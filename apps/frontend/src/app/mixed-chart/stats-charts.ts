import { ChartBacktestStats, ChartSparkBar, ChartSparkline, ChartStatsCharts } from '@interfaces';

const CHART_WIDTH: number = 100;
const CHART_HEIGHT: number = 20;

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
  const toY = (value: number): number => (range === 0 ? CHART_HEIGHT / 2 : CHART_HEIGHT - ((value - lowestValue) / range) * CHART_HEIGHT);
  const points: string = values.map((value: number, i: number) => `${toX(i, values.length)},${toY(value)}`).join(' ');
  return { points, zeroY: toY(0) };
}

function createUnderwaterArea(values: number[]): string {
  const highestValue: number = Math.max(...values);
  const toY = (value: number): number => (highestValue > 0 ? (value / highestValue) * CHART_HEIGHT : 0);
  const points: string[] = values.map((value: number, i: number) => `${toX(i, values.length)},${toY(value)}`);
  return ['0,0', ...points, `${CHART_WIDTH},0`].join(' ');
}

function createSparkBars(values: number[]): ChartSparkBar[] {
  const highestValue: number = Math.max(...values);
  const slotWidth: number = CHART_WIDTH / values.length;

  return values.map((value: number, index: number) => {
    const height: number = highestValue > 0 ? (value / highestValue) * CHART_HEIGHT : 0;
    return { x: index * slotWidth, y: CHART_HEIGHT - height, width: slotWidth * 0.7, height };
  });
}

function toX(index: number, count: number): number {
  return count > 1 ? (index / (count - 1)) * CHART_WIDTH : CHART_WIDTH / 2;
}
