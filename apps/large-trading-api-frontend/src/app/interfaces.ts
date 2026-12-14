import { ExchangeSymbol, Strategy, StrategyConfigMulti, Timeframe } from '@shared';

export interface ChartConfig {
  timeframe: Timeframe;
  times: number;
  commission: number;
  strategy: Strategy;
  autoParams: boolean;
  live: boolean;
  symbols: ExchangeSymbol[];
  autoSymbols: boolean;
  rank: number;
}

export interface StrategyConfig {
  default: Record<string, any>;
  autoParams?: Record<string, StrategyConfigMulti>;
}

export interface ChartCompactCircleMarker {
  time: number;
  price: number;
  side: string;
  color: string;
}

export interface ChartRenderedCompactCircle {
  x: number;
  y: number;
  side: string;
  color: string;
}

export interface ChartTrendLineSegment {
  startTime: number;
  startValue: number;
  endTime: number;
  endValue: number;
  startIndex: number;
  endIndex: number;
}

export interface ChartRenderedLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  highlighted: boolean;
}

export interface ChartBacktestStats {
  profit: number; // 1 = 1$
  numberOfTrades: number;
  averageTradeProfitPercent: number;
  maxDrawback: number;
}

export interface ChartIndicatorPresence {
  emaPeriods: Set<number>;
  smaPeriods: Set<number>;
  hasRsi: boolean;
  hasAtr: boolean;
  hasMacd: boolean;
  hasBb: boolean;
}
