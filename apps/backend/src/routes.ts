import { AlpacaFeed, Bar, Exchange, ExchangeSymbol, StrategyDefinition, StrategyParamRanges, StrategyParams, Timeframe } from '@shared';
import { BacktesterState, StrategyState } from '@interfaces';
import { once } from 'events';
import { Request, Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import AutoParams from './backtesting/auto-params/auto-params';
import Backtester from './backtesting/backtester/backtester';
import Live from './backtesting/live/live';
import Strategy from './strategy';
import Base from './base';
import clientDisconnect from './client-disconnect';
import clock from '@clock';
import alpaca from './exchanges/alpaca';
import binance from './exchanges/binance';
import kucoin from './exchanges/kucoin';
import Coinmarketcap from './other-apis/coinmarketcap';
import { countBars, formatDuration } from '@utils';

export default class Routes extends Base {
  private backtester = new Backtester();
  private autoParams = new AutoParams();
  private live = new Live();
  private cmc = new Coinmarketcap();
  private strategies: Record<string, Strategy> = {};
  private strategyModulePaths: Record<string, string> = {};

  constructor() {
    super();
    this.loadStrategies();
  }

  public async backtest(req: Request, res: Response): Promise<void> {
    const startTime = clock.now();
    const { timeframe, times, commission, rank, strategy, params, autoParamsRanges, symbols, autoSymbols } = req.body;

    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Transfer-Encoding', 'chunked');
    req.headers['accept-encoding'] = 'identity'; // disable gzip for this streaming response
    const heartbeat = setInterval(() => res.write('\n'), 20_000); // Keep the connection alive during long processing to prevent idle timeouts (~60s in Chrome/OS)

    try {
      this.throwIfUnknownStrategy(strategy);
      const exchangeSymbols: ExchangeSymbol[] = await this.getExchangeSymbols(autoSymbols, false, symbols, rank);
      let tickers: Bar[][] = await this.initBarsMulti(exchangeSymbols, timeframe, times);

      this.startProgress(this.countSteps(tickers, autoParamsRanges));
      tickers = await this.handleStrategies(tickers, strategy, params, autoParamsRanges, commission);

      for (let i = 0; i < tickers.length; i++) {
        const bars: Bar[] = tickers[i];
        (tickers[i] as any) = null; // free memory as frontend allocates it

        await this.backtestTicker(bars, commission);
        await this.streamBars(bars, res);
      }

      this.log(`Run finished in ${formatDuration(clock.now() - startTime)}`);
    } finally {
      this.endProgress();
      clearInterval(heartbeat);
    }
  }

  public async handleLive(req: Request, res: Response): Promise<void> {
    const { timeframe, times, commission, strategy, params, symbols, autoSymbols, rank } = req.body;

    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Transfer-Encoding', 'chunked');
    req.headers['accept-encoding'] = 'identity';
    const heartbeat: NodeJS.Timeout = setInterval(() => res.write('\n'), 20_000);

    try {
      this.throwIfUnknownStrategy(strategy);
      const exchangeSymbols: ExchangeSymbol[] = await this.getExchangeSymbols(autoSymbols, true, symbols, rank);
      const tickers: Bar[][] = await this.initBarsMulti(exchangeSymbols, timeframe, times, true);

      const onBars = (bars: Bar[]) => {
        if (!res.writableEnded) res.write(JSON.stringify(bars) + '\n');
      };

      await this.live.run(tickers, this.strategyModulePaths[strategy], params, commission, onBars);
    } finally {
      clearInterval(heartbeat);
    }
  }

  public async getSymbols(req: Request, res: Response): Promise<void> {
    switch (req.query.exchange as Exchange) {
      case Exchange.Binance:
        res.json(await binance.getPairs());
        break;
      case Exchange.Kucoin:
        res.json(await kucoin.fetchSymbols());
        break;
      case Exchange.Alpaca:
        res.json(await alpaca.fetchSymbols());
        break;
    }
  }

  public getStrategies(res: Response): void {
    const definitions: StrategyDefinition[] = Object.entries(this.strategies).map(([name, strategy]) => ({
      name,
      defaults: { params: strategy.defaultParams, autoParamsRanges: strategy.defaultAutoParamsRanges },
    }));

    res.json(definitions);
  }

  private loadStrategies(): void {
    const strategiesDir = path.join(__dirname, 'strategies');
    this.scanDir(strategiesDir);
  }

  private scanDir(dir: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        this.scanDir(fullPath);
      } else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) {
        try {
          const mod = require(fullPath);
          const ExportedClass = mod.default;

          if (typeof ExportedClass === 'function' && ExportedClass.name) {
            const key = ExportedClass.name.charAt(0).toLowerCase() + ExportedClass.name.slice(1);
            this.strategies[key] = new ExportedClass();
            this.strategyModulePaths[key] = fullPath;
          }
        } catch (err: any) {
          console.warn(`Failed to load strategy from ${fullPath}:`, err);
        }
      }
    }
  }

  private throwIfUnknownStrategy(name: string): void {
    if (!this.strategies[name]) throw new Error(`invalid strategy ${name}`);
  }

  /** every phase counts one step per bar it walks, so their shares of the progress bar fall out of the work they actually do */
  private countSteps(tickers: Bar[][], autoParamsRanges?: StrategyParamRanges): number {
    const bars: number = countBars(tickers);
    const signalSteps: number = autoParamsRanges ? this.autoParams.countSteps(tickers, autoParamsRanges) : bars;
    return signalSteps + bars;
  }

  private async handleStrategies(
    tickers: Bar[][],
    strategyName: string,
    params: StrategyParams,
    autoParamsRanges: StrategyParamRanges | undefined,
    commission: number,
  ): Promise<Bar[][]> {
    const strategy: Strategy = this.strategies[strategyName];

    if (autoParamsRanges) {
      tickers = await this.autoParams.handleStrategy(
        tickers,
        autoParamsRanges,
        strategy,
        this.strategyModulePaths[strategyName],
        commission,
        (steps: number) => this.addProgress(steps),
      );
    } else {
      await Promise.all(tickers.map((bars: Bar[]) => this.handleStrategy(bars, strategy, params)));
    }

    return tickers;
  }

  private async backtestTicker(bars: Bar[], commission: number): Promise<void> {
    const state: BacktesterState = {};
    const window: Bar[] = []; // grown by push, a slice per bar would copy the whole prefix and make the run quadratic

    for (const bar of bars) {
      await clientDisconnect.throwIfDisconnected();
      window.push(bar);
      this.backtester.stepCalcBacktestPerformance(window, state, commission);
      this.addProgress(1);
    }
  }

  private async streamBars(bars: Bar[], res: Response): Promise<void> {
    const line: string = JSON.stringify(bars) + '\n';
    const isDrained: boolean = res.write(line);
    if (!isDrained) await once(res, 'drain', { signal: clientDisconnect.signal });
  }

  private async handleStrategy(bars: Bar[], strategy: Strategy, params: StrategyParams): Promise<void> {
    bars.forEach((bar: Bar) => {
      bar.backtest = { signals: [] };
    });

    const state: StrategyState = {};
    const window: Bar[] = []; // grown by push, a slice per bar would copy the whole prefix and make the run quadratic

    for (let i = 0; i < bars.length; i++) {
      await clientDisconnect.throwIfDisconnected();
      window.push(bars[i]);
      await strategy.stepSetSignals(window, state, params);
      this.addProgress(1);
    }
  }

  private async initBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, fetchLatest?: boolean): Promise<Bar[]> {
    const { exchange, symbol, feed } = exchangeSymbol;

    switch (exchange) {
      case Exchange.Binance:
        return binance.initBarsDatabase(symbol, timeframe, fetchLatest);
      case Exchange.Kucoin:
        return kucoin.initBarsDatabase(symbol, timeframe, fetchLatest);
      case Exchange.Alpaca:
        return alpaca.initBarsDatabase(symbol, timeframe, feed, fetchLatest);
    }
  }

  private initBarsMulti(exchangeSymbols: ExchangeSymbol[], timeframe: Timeframe, times: number, fetchLatest?: boolean): Promise<Bar[][]> {
    return Promise.all(
      exchangeSymbols.map(async (exchangeSymbol: ExchangeSymbol) => {
        const description: string = `${exchangeSymbol.exchange} ${exchangeSymbol.symbol}`;

        const bars: Bar[] = await this.initBars(exchangeSymbol, timeframe, fetchLatest).catch((err: any) => {
          throw new Error(`${description}: ${this.getErrorMessage(err)}`);
        });

        if (!bars.length) throw new Error(`${description}: no bars`);
        return bars.slice(-1000 * Number(times)); // get last times * 1000 timeframes
      }),
    );
  }

  private async getExchangeSymbols(
    autoSymbols: boolean,
    isLive: boolean,
    symbols?: ExchangeSymbol[],
    rank?: number,
  ): Promise<ExchangeSymbol[]> {
    if (autoSymbols) {
      const indices: string[] = ['SPY', 'QQQ', 'IWM', 'DAX'];
      const feed: AlpacaFeed | undefined = isLive ? AlpacaFeed.Iex : undefined;
      const [stockSymbols, cryptoSymbols] = await Promise.all([this.getMultiStocks(rank!, indices), this.getMultiCryptos(rank!)]);
      return [
        ...stockSymbols.map((symbol) => ({ exchange: Exchange.Alpaca, symbol, feed })),
        ...indices.map((symbol) => ({ exchange: Exchange.Alpaca, symbol, feed })),
        ...cryptoSymbols.map((symbol) => ({ exchange: Exchange.Binance, symbol })),
      ];
    }

    return symbols!;
  }

  private async getMultiStocks(rank: number, indices: string[]): Promise<string[]> {
    const mostActiveStocks: string[] = await alpaca.getMostActiveStocks(rank + indices.length);
    return mostActiveStocks.filter((symbol: string) => !indices.includes(symbol)).slice(0, rank);
  }

  private async getMultiCryptos(rank: number): Promise<string[]> {
    const cmcTickers: string[] = await this.cmc.getCryptosByMarketCap(rank);
    const binanceAllPairs: string[] = await binance.getPairs();
    const binancePairs: Array<string | undefined> = binance.symbolsToPairs(cmcTickers, binanceAllPairs);
    const pairsFiltered: string[] = binancePairs.filter((c: string | undefined) => c) as string[];
    const rankPairs: string[] = pairsFiltered.slice(0, rank);
    return rankPairs;
  }
}
