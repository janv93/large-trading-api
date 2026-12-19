export function calcWilderAverage(previousAverage: number, value: number, period: number): number {
  return (previousAverage * (period - 1) + value) / period;
}
