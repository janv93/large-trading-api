import { AlpacaFeed, Exchange, ExchangeSymbol, Strategy, Timeframe } from '@shared';
import { ChartConfig } from '@interfaces';

const STORAGE_KEY = 'large-trading.chartConfig.v1';

const DEFAULT_CONFIG: ChartConfig = {
  timeframe: Timeframe._1Hour,
  times: 1,
  commission: 0.0006, // per trade: exchange fee plus half the estimated spread
  strategy: Strategy.Example,
  autoParams: false,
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
    times: getPositiveInteger(value?.times, DEFAULT_CONFIG.times),
    commission: getNonNegativeNumber(value?.commission, DEFAULT_CONFIG.commission),
    strategy: getAllowedValue(value?.strategy, Object.values(Strategy), DEFAULT_CONFIG.strategy),
    autoParams: Boolean(value?.autoParams),
    live: Boolean(value?.live),
    symbols: symbols.length ? symbols : structuredClone(DEFAULT_CONFIG.symbols),
    autoSymbols: Boolean(value?.autoSymbols),
    rank: getPositiveInteger(value?.rank, DEFAULT_CONFIG.rank),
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

function getValidSymbols(symbols: ExchangeSymbol[] | undefined): ExchangeSymbol[] {
  if (!Array.isArray(symbols)) return [];
  const exchanges: Exchange[] = Object.values(Exchange);
  const validSymbols: ExchangeSymbol[] = symbols.filter(
    (item: ExchangeSymbol) => exchanges.includes(item?.exchange) && typeof item?.symbol === 'string' && item.symbol.trim(),
  );

  return validSymbols.map((item: ExchangeSymbol) => ({
    exchange: item.exchange,
    symbol: item.symbol.trim().toUpperCase(),
    ...(item.exchange === Exchange.Alpaca && item.feed === AlpacaFeed.Iex ? { feed: AlpacaFeed.Iex } : {}),
  }));
}

function getAllowedValue<T>(value: unknown, allowedValues: T[], fallback: T): T {
  return allowedValues.includes(value as T) ? (value as T) : fallback;
}

function getPositiveInteger(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function getNonNegativeNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}
