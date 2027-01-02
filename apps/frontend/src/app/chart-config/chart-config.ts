import {
  AlpacaFeed,
  Exchange,
  ExchangeSymbol,
  StrategyDefinition,
  StrategyParamRange,
  StrategyParamRanges,
  StrategyParams,
  StrategySettings,
  Timeframe,
} from '@shared';
import { ChartConfig } from '@interfaces';

export const BAR_COUNT_IN_THOUSANDS_OPTIONS: number[] = [1, 10, 100, 200, 1000];
export const MAX_RANK = 96;

const STORAGE_KEY = 'large-trading.chartConfig.v1';

const DEFAULT_CONFIG: ChartConfig = {
  timeframe: Timeframe._1Hour,
  barCountInThousands: 1,
  commission: 0.0006, // per trade: exchange fee plus half the estimated spread
  strategy: 'example',
  strategySettings: {},
  autoParams: false,
  autoParamsIncludeTradingCosts: false,
  simulateTicks: false,
  live: false,
  symbols: [{ exchange: Exchange.Binance, symbol: 'BTCUSDT' }],
  autoSymbols: false,
  rank: 15,
};

export function copyChartConfig(config: ChartConfig): ChartConfig {
  return structuredClone(config);
}

export function normalizeChartConfig(value: Partial<ChartConfig> | null | undefined): ChartConfig {
  const symbols: ExchangeSymbol[] = getValidSymbols(value?.symbols);

  return {
    timeframe: getAllowedValue(value?.timeframe, Object.values(Timeframe), DEFAULT_CONFIG.timeframe),
    barCountInThousands: getPositiveInteger(value?.barCountInThousands, DEFAULT_CONFIG.barCountInThousands),
    commission: getNonNegativeNumber(value?.commission, DEFAULT_CONFIG.commission),
    strategy: getNonEmptyString(value?.strategy, DEFAULT_CONFIG.strategy),
    strategySettings: getStoredStrategySettings(value?.strategySettings),
    autoParams: Boolean(value?.autoParams),
    autoParamsIncludeTradingCosts: Boolean(value?.autoParamsIncludeTradingCosts),
    simulateTicks: Boolean(value?.simulateTicks),
    live: Boolean(value?.live),
    symbols: symbols.length ? symbols : structuredClone(DEFAULT_CONFIG.symbols),
    autoSymbols: Boolean(value?.autoSymbols),
    rank: Math.min(getPositiveInteger(value?.rank, DEFAULT_CONFIG.rank), MAX_RANK),
  };
}

export function loadChartConfig(): ChartConfig {
  try {
    const storedConfig: string | null = localStorage.getItem(STORAGE_KEY);
    return storedConfig ? normalizeChartConfig(JSON.parse(storedConfig)) : copyChartConfig(DEFAULT_CONFIG);
  } catch {
    return copyChartConfig(DEFAULT_CONFIG);
  }
}

export function saveChartConfig(config: ChartConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // The current configuration remains usable when browser storage is unavailable.
  }
}

export function isMultiConfig(config: ChartConfig): boolean {
  return config.autoSymbols || config.symbols.length !== 1;
}

export function getKnownStrategy(strategy: string, definitions: StrategyDefinition[]): string {
  const names: string[] = definitions.map((d: StrategyDefinition) => d.name);
  return getAllowedValue(strategy, names, DEFAULT_CONFIG.strategy);
}

export function getStrategySettings(definition: StrategyDefinition, storedSettings?: StrategySettings): StrategySettings {
  const params: StrategyParams = {};
  const autoParamsRanges: StrategyParamRanges = {};

  for (const [key, defaultValue] of Object.entries(definition.defaults.params)) {
    const storedValue: unknown = storedSettings?.params[key];
    const storedRange: unknown = storedSettings?.autoParamsRanges[key];
    const defaultRange: StrategyParamRange | undefined = definition.defaults.autoParamsRanges[key];
    const fixedRange: StrategyParamRange = { min: defaultValue, max: defaultValue, step: 1 };
    params[key] = isFiniteNumber(storedValue) ? storedValue : defaultValue;
    autoParamsRanges[key] = { ...(isValidParamRange(storedRange) ? storedRange : (defaultRange ?? fixedRange)) };
  }

  return { params, autoParamsRanges };
}

export function isValidParamRange(range: unknown): range is StrategyParamRange {
  if (!isObject(range)) return false;
  const { min, max, step } = range;
  return isFiniteNumber(min) && isFiniteNumber(max) && isFiniteNumber(step) && min <= max && step > 0;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isPositiveInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value > 0;
}

export function getExchangeTimeframes(exchange: Exchange): Timeframe[] {
  const unsupportedTimeframes: Timeframe[] = getUnsupportedTimeframes(exchange);
  return Object.values(Timeframe).filter((timeframe: Timeframe) => !unsupportedTimeframes.includes(timeframe));
}

function getUnsupportedTimeframes(exchange: Exchange): Timeframe[] {
  switch (exchange) {
    case Exchange.Alpaca:
      return [Timeframe._3Days];
    case Exchange.Binance:
      return [Timeframe._3Months, Timeframe._6Months];
    case Exchange.Kucoin:
      return [Timeframe._6Hours, Timeframe._3Days, Timeframe._1Month, Timeframe._3Months, Timeframe._6Months];
  }
}

function getStoredStrategySettings(value: unknown): Record<string, StrategySettings> {
  if (!isObject(value)) return {};
  const storedSettings = Object.entries(value).filter((entry): entry is [string, StrategySettings] => isStrategySettings(entry[1]));
  return Object.fromEntries(storedSettings);
}

function isStrategySettings(value: unknown): value is StrategySettings {
  return isObject(value) && isObject(value.params) && isObject(value.autoParamsRanges);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getValidSymbols(symbols: ExchangeSymbol[] | undefined): ExchangeSymbol[] {
  if (!Array.isArray(symbols)) return [];
  const EXCHANGES: Exchange[] = Object.values(Exchange);
  const validSymbols: ExchangeSymbol[] = symbols.filter(
    (item: ExchangeSymbol) => EXCHANGES.includes(item?.exchange) && typeof item?.symbol === 'string' && item.symbol.trim(),
  );

  return validSymbols.map((item: ExchangeSymbol) => {
    const symbol: ExchangeSymbol = { exchange: item.exchange, symbol: item.symbol.trim().toUpperCase() };
    if (item.exchange === Exchange.Alpaca) symbol.feed = getAllowedValue(item.feed, Object.values(AlpacaFeed), AlpacaFeed.Sip);
    return symbol;
  });
}

function getAllowedValue<T>(value: unknown, allowedValues: T[], fallback: T): T {
  return allowedValues.includes(value as T) ? (value as T) : fallback;
}

function getNonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback;
}

function getPositiveInteger(value: unknown, fallback: number): number {
  const number = Number(value);
  return isPositiveInteger(number) ? number : fallback;
}

function getNonNegativeNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}
