import { LinearFunction } from './linear-function';

export enum Exchange {
  Binance = 'BINANCE',
  Kucoin = 'KUCOIN',
  Alpaca = 'ALPACA',
}

export enum Timeframe {
  _1Minute = '1m',
  _5Minutes = '5m',
  _15Minutes = '15m',
  _30Minutes = '30m',
  _1Hour = '1h',
  _2Hours = '2h',
  _4Hours = '4h',
  _6Hours = '6h',
  _8Hours = '8h',
  _12Hours = '12h',
  _1Day = '1d',
  _3Days = '3d',
  _1Week = '1w',
  _1Month = '1M',
  _3Months = '3M',
  _6Months = '6M',
}

export enum Signal {
  // these are set in the backtests
  Buy = 'BUY',
  Sell = 'SELL',
  Exit = 'EXIT', // exit a specific position
  ExitAll = 'EXITALL', // exit all active positions
  // these are only set by the backtester
  Liquidation = 'LIQUIDATION',
  TakeProfit = 'TAKEPROFIT',
  StopLoss = 'STOPLOSS',
}

export enum AlpacaFeed {
  Sip = 'sip',
  Iex = 'iex',
}

export enum Slope {
  Ascending = 'ASC',
  Descending = 'DESC',
}

export enum Direction {
  Up = 'UP',
  Down = 'DOWN',
}

export enum PivotPointSide {
  High = 'HIGH',
  Low = 'LOW',
}

export enum MarketStructureType {
  HH = 'HH',
  HL = 'HL',
  LH = 'LH',
  LL = 'LL',
}

export enum TrendLinePosition {
  Above = 'ABOVE',
  Below = 'BELOW',
}

export enum Indicator {
  Ema = 'EMA',
  Sma = 'SMA',
  MacdLine = 'MACD_LINE',
  MacdSignal = 'MACD_SIGNAL',
  MacdHistogram = 'MACD_HISTOGRAM',
  Rsi = 'RSI',
  AverageGain = 'AVERAGE_GAIN',
  AverageLoss = 'AVERAGE_LOSS',
  UpperBollingerBand = 'UPPER_BOLLINGER_BAND',
  MiddleBollingerBand = 'MIDDLE_BOLLINGER_BAND',
  LowerBollingerBand = 'LOWER_BOLLINGER_BAND',
  Atr = 'ATR',
}

export enum FrameType {
  Heartbeat,
  Bars,
  Error,
}

export interface ExchangeSymbol {
  exchange: Exchange;
  symbol: string;
  feed?: AlpacaFeed;
}

export interface StrategyDefinition {
  name: string;
  defaults: StrategySettings;
}

export interface StrategySettings {
  params: StrategyParams;
  autoParamsRanges: StrategyParamRanges;
}

// custom params for each strategy
export type StrategyParams = Record<string, number>;

export type StrategyParamRanges = Record<string, StrategyParamRange>;

export interface StrategyParamRange {
  min: number;
  max: number;
  step: number;
}

export interface Bar {
  openTime: number;
  prices: BarPrices;
  volume: number;
  tradeCount?: number;
  fundingRate: number;
}

export interface BarPrices {
  open: number;
  close: number;
  high: number;
  low: number;
}

export interface BarsHeader extends ExchangeSymbol {
  timeframe: Timeframe;
  count: number;
  numberColumns: BarsHeaderNumberColumn[];
  objectColumnEntries: [number, unknown][][];
}

export interface BarsHeaderNumberColumn {
  name: string;
  period?: number;
}

export interface BacktestSignal {
  readonly uniqueIdentifier?: string; // only needed for live mode, in case multiple ticks within the same bar trigger the same signal, this is used to deduplicate them
  readonly signal: Signal;
  readonly price: number;
  readonly size?: number; // not required if exit
  readonly positionExitTrigger?: PositionExitTrigger;
  readonly entrySignalReferences?: readonly SignalReference[]; // only for exits to refer to the position which is exited
}

export interface SignalReference {
  readonly barIndex: number;
  readonly signalIndex: number; // index of the signal in the bar's backtest signals array in case there are multiple signals in the same bar
}

export interface PositionExitTrigger {
  readonly tpSl?: TakeProfitStopLoss;
  readonly tSl?: TrailingStopLoss;
}

export interface TakeProfitStopLoss {
  readonly takeProfit: number;
  readonly stopLoss: number;
  readonly asVolatilityFactor?: boolean; // if true, tp/sl are multiplied by (ATR / price) of the completed bars before entry
}

export interface TrailingStopLoss {
  readonly stopLoss: number; // if percentOfProfit is set, this serves as minimum stopLoss
  readonly percentOfProfit?: number; // use percent of peak profit as stop loss
}

export interface PivotPoint {
  space: number;
  side: PivotPointSide;
  marketStructure?: MarketStructureType;
}

export interface MarketStructureStats {
  direction: Direction;
  streak: number;
}

export interface RsiDivergenceData {
  regular?: number;
  hidden?: number;
  originTrendLines: readonly TrendLine[];
}

export interface TrendLine {
  readonly function: LinearFunction;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly breakThroughIndex?: number;
  readonly length: number;
  readonly slope: Slope;
  readonly position: TrendLinePosition;
  readonly againstTrend?: boolean;
}

export interface BarCandlestickPatterns {
  // single-candle
  doji?: boolean;
  hammer?: boolean;
  hangingMan?: boolean;
  invertedHammer?: boolean;
  shootingStar?: boolean;
  bullishMarubozu?: boolean;
  bearishMarubozu?: boolean;
  spinningTop?: boolean;
  // two-candle
  bullishEngulfing?: boolean;
  bearishEngulfing?: boolean;
  bullishHarami?: boolean;
  bearishHarami?: boolean;
  piercingLine?: boolean;
  darkCloudCover?: boolean;
  tweezersTop?: boolean;
  tweezersBottom?: boolean;
  // three-candle
  morningStar?: boolean;
  eveningStar?: boolean;
  threeWhiteSoldiers?: boolean;
  threeBlackCrows?: boolean;
}
