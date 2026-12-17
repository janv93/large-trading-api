import { ExchangeSymbol, Strategy, StrategyConfigMulti, Timeframe } from '@shared';
import { ISeriesApi } from 'lightweight-charts';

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
  autoParams: Record<string, StrategyConfigMulti>;
}

export interface LoadingStatus {
  text: string;
  info: string;
  isError: boolean;
}

export interface ChartLegendValue {
  label: string;
  value: string;
}

export interface ChartCrosshairPrice {
  text: string;
  top: number;
}

export interface ChartPriceScaleWidths {
  left: number;
  right: number;
}

export interface ChartCompactCircleMarker {
  time: number;
  price: number;
  isBelowBar: boolean;
  color: string;
}

export interface ChartRenderedCompactCircle {
  x: number;
  y: number;
  isBelowBar: boolean;
  color: string;
}

export interface ChartRenderedSignalMarker {
  x: number;
  barEdgeY: number;
  marker: ChartSignalMarker;
  isHighlighted: boolean;
}

export interface ChartSignalMarkerBox {
  marker: ChartSignalMarker;
  left: number;
  top: number;
  width: number;
  height: number;
  labelWidth: number;
}

export interface ChartSignalMarker {
  id: string;
  time: number;
  barEdgePrice: number;
  isBelowBar: boolean;
  stackIndex: number;
  label: string;
  sizeText?: string;
  color: string;
  entrySignalMarkerIds: string[];
  exitSignalMarkerIds: string[];
}

export interface ChartSignalPriceLine {
  time: number;
  price: number;
  colors: string[];
  signalMarkerIds: string[];
}

export interface ChartRenderedSignalPriceLine {
  x: number;
  y: number;
  colors: string[];
  isHighlighted: boolean;
}

export interface ChartTimedItem {
  time: number;
}

export interface ChartTrendLineSegment {
  startTime: number;
  startValue: number;
  endTime: number;
  endValue: number;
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
  maxDrawdown: number;
  profitHistory: number[];
  drawdownHistory: number[];
  tradesHistory: number[];
  averageTradeProfitPercentHistory: number[];
}

export interface ChartStatsCharts {
  profitLine: ChartSparkline;
  drawdownArea: string;
  tradesBars: ChartSparkBar[];
  averageTradeProfitLine: ChartSparkline;
}

export interface ChartSparkline {
  points: string;
  zeroY: number;
}

export interface ChartSparkBar {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChartIndicatorPresence {
  emaPeriods: Set<number>;
  smaPeriods: Set<number>;
  hasRsi: boolean;
  hasAtr: boolean;
  hasMacd: boolean;
  hasBb: boolean;
}

export interface ChartBollingerBandsSeries {
  upper: ISeriesApi<'Line'>;
  middle: ISeriesApi<'Line'>;
  lower: ISeriesApi<'Line'>;
}
