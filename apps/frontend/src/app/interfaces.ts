import { ExchangeSymbol, StrategySettings, Timeframe } from '@shared';
import { IRange, ISeriesApi, SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';

export enum RunStatus {
  Idle,
  Running,
  Stopping,
}

export interface ChartConfig {
  timeframe: Timeframe;
  barCountInThousands: number;
  commission: number;
  strategy: string;
  strategySettings: Record<string, StrategySettings>;
  autoParams: boolean;
  autoParamsIncludeTradingCosts: boolean;
  simulateTicks: boolean;
  live: boolean;
  symbols: ExchangeSymbol[];
  autoSymbols: boolean;
  rank: number;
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

export interface ChartPoint {
  time: UTCTimestamp;
  value: number;
}

export interface ChartTimeAxisDragStart {
  x: number;
  barRange: IRange<number>;
}

export interface ChartCompactCircleMarker {
  barIndex: number;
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
}

export interface ChartSignalMarker {
  id: string;
  barIndex: number;
  barEdgePrice: number;
  isBelowBar: boolean;
  label: string;
  size?: number;
  sizeText?: string;
  color: string;
  entrySignalMarkerIds: string[];
  exitSignalMarkerIds: string[];
}

export interface ChartSignalPriceLine {
  barIndex: number;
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

export interface ChartBarItem {
  barIndex: number;
}

export interface ChartSeriesMarker {
  barIndex: number;
  marker: SeriesMarker<Time>;
}

export interface ChartTrendLineSegment {
  startIndex: number;
  startValue: number;
  endIndex: number;
  endValue: number;
}

export interface ChartRenderedLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isHighlighted: boolean;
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
