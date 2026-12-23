import { StrategyDefinition } from '@shared';

export interface RegisteredStrategy {
  definition: StrategyDefinition;
  strategyModulePath: string;
}

export interface StrategyState {
  barDone?: boolean;
  [key: string]: any;
}
