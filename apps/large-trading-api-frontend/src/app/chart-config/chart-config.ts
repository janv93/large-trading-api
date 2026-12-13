import { AlpacaFeed, Exchange, Strategy, Timeframe } from '@shared';
import { ChartConfig } from '../interfaces';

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
  const timeframes = Object.values(Timeframe);
  const strategies = Object.values(Strategy);
  const exchanges = Object.values(Exchange);

  const symbols = Array.isArray(value?.symbols)
    ? value.symbols
        .filter((item) => exchanges.includes(item?.exchange) && typeof item?.symbol === 'string' && item.symbol.trim())
        .map((item) => ({
          exchange: item.exchange,
          symbol: item.symbol.trim().toUpperCase(),
          ...(item.exchange === Exchange.Alpaca && item.feed === AlpacaFeed.Iex ? { feed: AlpacaFeed.Iex } : {}),
        }))
    : DEFAULT_CONFIG.symbols;

  const strategyValue = value?.strategy;

  return {
    timeframe: timeframes.includes(value?.timeframe as Timeframe) ? value!.timeframe! : DEFAULT_CONFIG.timeframe,
    times: positiveInteger(value?.times, DEFAULT_CONFIG.times),
    commission: nonNegativeNumber(value?.commission, DEFAULT_CONFIG.commission),
    strategy: strategies.includes(strategyValue as Strategy) ? (strategyValue as Strategy) : DEFAULT_CONFIG.strategy,
    autoParams: Boolean(value?.autoParams),
    live: Boolean(value?.live),
    symbols: symbols.length ? symbols : copyChartConfig(DEFAULT_CONFIG).symbols,
    autoSymbols: Boolean(value?.autoSymbols),
    rank: positiveInteger(value?.rank, DEFAULT_CONFIG.rank),
  };
}

export function loadChartConfig(): ChartConfig {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? normalizeChartConfig(JSON.parse(stored)) : copyChartConfig(DEFAULT_CONFIG);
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

function positiveInteger(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}
