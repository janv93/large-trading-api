import { AlpacaFeed, Bar, Exchange, ExchangeSymbol, StrategyDefinition, StrategyParamRanges, StrategyParams, Timeframe } from '@shared';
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
    this.loadStrategiesFromDirectory(path.join(__dirname, 'strategies'));
  }

  public async backtest(req: Request, res: Response): Promise<void> {
    const startTime = clock.now();
    const { timeframe, times, commission, rank, strategy, params, autoParamsRanges, symbols, autoSymbols } = req.body;

    await this.streamResponse(req, res, async () => {
      try {
        this.throwIfUnknownStrategy(strategy);
        const exchangeSymbols: ExchangeSymbol[] = await this.getExchangeSymbols(autoSymbols, false, symbols, rank);
        const tickers: Bar[][] = await this.getBarsMulti(exchangeSymbols, timeframe, times);

        this.startProgress(this.countSteps(tickers, autoParamsRanges));
        await this.handleStrategies(tickers, strategy, params, autoParamsRanges, commission);

        for (let i = 0; i < tickers.length; i++) {
          const bars: Bar[] = tickers[i];
          (tickers[i] as any) = null; // free memory as frontend allocates it

          await this.backtester.calcBacktestPerformanceForAllBars(bars, commission, () => this.completeStep());
          await this.streamBars(bars, res);
        }

        this.log(`Run finished in ${formatDuration(clock.now() - startTime)}`);
      } finally {
        this.endProgress();
      }
    });
  }

  public async handleLive(req: Request, res: Response): Promise<void> {
    const { timeframe, times, commission, strategy, params, symbols, autoSymbols, rank } = req.body;

    await this.streamResponse(req, res, async () => {
      this.throwIfUnknownStrategy(strategy);
      const exchangeSymbols: ExchangeSymbol[] = await this.getExchangeSymbols(autoSymbols, true, symbols, rank);
      const tickers: Bar[][] = await this.getBarsMulti(exchangeSymbols, timeframe, times, true);

      const onBars = (bars: Bar[]) => {
        if (!res.writableEnded) res.write(JSON.stringify(bars) + '\n');
      };

      await this.live.run(tickers, this.strategyModulePaths[strategy], params, commission, onBars);
    });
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

  private async streamResponse(req: Request, res: Response, writeResponse: () => Promise<void>): Promise<void> {
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Transfer-Encoding', 'chunked');
    req.headers['accept-encoding'] = 'identity'; // disable gzip for this streaming response
    // Keep the connection alive during long processing to prevent idle timeouts (~60s in Chrome/OS)
    const heartbeat: NodeJS.Timeout = setInterval(() => res.write('\n'), 20_000);

    try {
      await writeResponse();
    } finally {
      clearInterval(heartbeat);
    }
  }

  private loadStrategiesFromDirectory(directoryPath: string): void {
    const entries = fs.readdirSync(directoryPath, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(directoryPath, entry.name);

      if (entry.isDirectory()) {
        this.loadStrategiesFromDirectory(fullPath);
      } else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) {
        try {
          const strategyModule = require(fullPath);
          const strategyClass = strategyModule.default;

          if (typeof strategyClass === 'function' && strategyClass.name) {
            const strategyName = strategyClass.name.charAt(0).toLowerCase() + strategyClass.name.slice(1);
            this.strategies[strategyName] = new strategyClass();
            this.strategyModulePaths[strategyName] = fullPath;
          }
        } catch (err) {
          this.logErr(`Failed to load strategy from ${fullPath}:`, err);
          throw err;
        }
      }
    }
  }

  private throwIfUnknownStrategy(strategyName: string): void {
    if (!this.strategies[strategyName]) throw new Error(`invalid strategy ${strategyName}`);
  }

  /** every phase counts one step per bar it walks, so their shares of the progress bar fall out of the work they actually do */
  private countSteps(tickers: Bar[][], autoParamsRanges?: StrategyParamRanges): number {
    const barCount: number = countBars(tickers);
    const autoParamsSteps: number = autoParamsRanges ? this.autoParams.countSteps(tickers, autoParamsRanges) : 0;
    return autoParamsSteps + barCount * 2;
  }

  private async handleStrategies(
    tickers: Bar[][],
    strategyName: string,
    params: StrategyParams,
    autoParamsRanges: StrategyParamRanges | undefined,
    commission: number,
  ): Promise<void> {
    const strategyParams: StrategyParams = autoParamsRanges
      ? await this.autoParams.getBestParams(
          tickers,
          autoParamsRanges,
          this.strategyModulePaths[strategyName],
          commission,
          (steps: number) => this.addProgress(steps),
        )
      : params;

    await Promise.all(tickers.map((bars: Bar[]) => this.handleStrategy(bars, this.strategies[strategyName], strategyParams)));
  }

  private async completeStep(): Promise<void> {
    await clientDisconnect.throwIfDisconnected();
    this.addProgress(1);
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

    await strategy.setSignalsForAllBars(bars, params, () => this.completeStep());
  }

  private async getBars(
    exchangeSymbol: ExchangeSymbol,
    timeframe: Timeframe,
    newestBarCount: number,
    fetchLatest?: boolean,
  ): Promise<Bar[]> {
    const { exchange, symbol, feed } = exchangeSymbol;

    switch (exchange) {
      case Exchange.Binance:
        return binance.getBars(symbol, timeframe, newestBarCount, fetchLatest);
      case Exchange.Kucoin:
        return kucoin.getBars(symbol, timeframe, newestBarCount, fetchLatest);
      case Exchange.Alpaca:
        return alpaca.getBars(symbol, timeframe, newestBarCount, feed, fetchLatest);
    }
  }

  private getBarsMulti(exchangeSymbols: ExchangeSymbol[], timeframe: Timeframe, times: number, fetchLatest?: boolean): Promise<Bar[][]> {
    const barCount: number = 1000 * Number(times); // get last times * 1000 timeframes

    return Promise.all(
      exchangeSymbols.map(async (exchangeSymbol: ExchangeSymbol) => {
        const description: string = `${exchangeSymbol.exchange} ${exchangeSymbol.symbol}`;

        const bars: Bar[] = await this.getBars(exchangeSymbol, timeframe, barCount, fetchLatest).catch((err: any) => {
          throw new Error(`${description}: ${this.getErrorMessage(err)}`);
        });

        if (!bars.length) throw new Error(`${description}: no bars`);
        return bars;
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
      const INDICES: string[] = ['SPY', 'QQQ', 'IWM', 'DAX'];
      const feed: AlpacaFeed | undefined = isLive ? AlpacaFeed.Iex : undefined;
      const [stockSymbols, cryptoPairs] = await Promise.all([this.getTopStockSymbols(rank!, INDICES), this.getTopCryptoPairs(rank!)]);
      return [
        ...stockSymbols.map((symbol) => ({ exchange: Exchange.Alpaca, symbol, feed })),
        ...INDICES.map((symbol) => ({ exchange: Exchange.Alpaca, symbol, feed })),
        ...cryptoPairs.map((pair) => ({ exchange: Exchange.Binance, symbol: pair })),
      ];
    }

    return symbols!;
  }

  private async getTopStockSymbols(rank: number, indices: string[]): Promise<string[]> {
    const mostActiveStocks: string[] = await alpaca.getMostActiveStocks(rank + indices.length);
    return mostActiveStocks.filter((symbol: string) => !indices.includes(symbol)).slice(0, rank);
  }

  private async getTopCryptoPairs(rank: number): Promise<string[]> {
    const cmcSymbols: string[] = await this.cmc.getCryptosByMarketCap(rank);
    const binanceAllPairs: string[] = await binance.getPairs();
    const binancePairs: Array<string | undefined> = binance.symbolsToPairs(cmcSymbols, binanceAllPairs);
    const pairsFiltered: string[] = binancePairs.filter((pair: string | undefined): pair is string => pair !== undefined);
    return pairsFiltered.slice(0, rank);
  }
}
