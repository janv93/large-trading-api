import { TickPatterns } from '@interfaces';
import { BAR_TYPES } from '../src/backtesting/tick-simulation/bar-type';

export const VARIED_TICK_PATTERNS: TickPatterns = createTickPatterns((_barType) => [
  [30, 15, 0, 20, 35, 50, 70, 85, 100, 80],
  [60, 75, 90, 100, 80, 55, 40, 25, 10, 0],
  [40, 20, 5, 30, 60, 45, 30, 65, 100, 80, 50, 20, 45, 75, 40, 0, 25, 50],
  [70, 100, 85, 60, 35, 60, 80, 55, 30, 15, 0, 30, 55],
]);

export function createTickPatterns(getPatterns: (barType: string) => number[][]): TickPatterns {
  return Object.fromEntries(BAR_TYPES.map((barType) => [barType, getPatterns(barType)]));
}
