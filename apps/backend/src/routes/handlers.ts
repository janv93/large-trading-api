import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, FrameType, Timeframe } from '@shared';
import { Request, RequestHandler, Response } from 'express';
import BacktestPool from '../backtesting/backtest-pool/backtest-pool';
import Live from '../backtesting/live/live';
import Run from '../backtesting/run';
import Base from '../base';
import executionContext from '../execution-context';
import alpaca from '../exchanges/alpaca';
import barHistory from '../exchanges/bar-history';
import binance from '../exchanges/binance';
import kucoin from '../exchanges/kucoin';
import StrategyRegistry from './strategy-registry';
import { getAutoSymbols } from './auto-symbols';
import { FRAMES_CONTENT_TYPE } from '@constants';
import { clock, formatDuration, writeFrame } from '@utils';

export default class Handlers extends Base {
  private activeRun?: Run;
  private readonly strategyRegistry = new StrategyRegistry();

  public readonly startBacktest: RequestHandler = (req, res, next) => {
    return this.startRun(req, res, false).catch(next);
  };

  public readonly startLive: RequestHandler = (req, res, next) => {
    return this.startRun(req, res, true).catch(next);
  };

  public readonly stopRun: RequestHandler<{ runId: string }> = (req, res) => {
    if (this.activeRun?.id === req.params.runId) this.activeRun.stop();
    res.status(202).end();
  };

  public readonly getSymbols: RequestHandler = async (req, res, next) => {
    try {
      const symbols = await this.getExchangeSymbols(req.query.exchange as Exchange);
      res.json(symbols);
    } catch (err) {
      next(err);
    }
  };

  public readonly getStrategies: RequestHandler = (_req, res) => {
    res.json(this.strategyRegistry.getDefinitions());
  };

  public readonly keepConnectionOpen: RequestHandler = (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.flushHeaders();
  };

  private async getExchangeSymbols(exchange: Exchange): Promise<string[]> {
    switch (exchange) {
      case Exchange.Binance:
        return binance.getPairs();
      case Exchange.Kucoin:
        return kucoin.fetchSymbols();
      case Exchange.Alpaca:
        this.requireAlpacaCredentials();
        return alpaca.fetchSymbols();
    }
  }

  private async startRun(req: Request, res: Response, isLive: boolean): Promise<void> {
    res.setHeader('Content-Type', FRAMES_CONTENT_TYPE);
    if (this.activeRun) throw new Error('Another run is still active');

    this.activeRun = new Run(isLive, res.locals.abortController);

    // Keep the connection alive during long processing to prevent idle timeouts (~60s in Chrome/OS)
    const heartbeat: NodeJS.Timeout = setInterval(() => writeFrame(res, FrameType.Heartbeat, new Uint8Array()), 20_000);

    try {
      res.setHeader('X-Run-Id', this.activeRun.id);
      res.setHeader('Access-Control-Expose-Headers', 'X-Run-Id');
      res.setHeader('Transfer-Encoding', 'chunked');
      req.headers['accept-encoding'] = 'identity'; // disable gzip for this streaming response
      res.flushHeaders();

      const { strategy, autoSymbols, symbols, commission, params, autoParamsRanges, autoParamsIncludeTradingCosts, simulateTicks } =
        req.body;
      const strategyModulePath: string = this.strategyRegistry.getModulePath(strategy);
      const usesAlpaca: boolean = autoSymbols || symbols.some((item: ExchangeSymbol) => item.exchange === Exchange.Alpaca);
      if (usesAlpaca) this.requireAlpacaCredentials();

      const startTime: number = clock.now();
      const tickers: Bars[] = await this.loadTickers(req, this.activeRun);

      if (isLive) {
        const live = new Live(this.activeRun);
        await live.run(tickers, strategyModulePath, params, commission, res);
      } else {
        const backtestPool = new BacktestPool(tickers, strategyModulePath, commission, autoParamsIncludeTradingCosts, simulateTicks);
        tickers.length = 0;
        await backtestPool.runBacktests(params, res, autoParamsRanges);
        this.log(`Run finished in ${formatDuration(clock.now() - startTime)}`);
      }
    } catch (err) {
      if (!executionContext.isCancellation(err, this.activeRun.signal)) throw err;
    } finally {
      clearInterval(heartbeat);
      this.activeRun = undefined;
    }

    res.end();
  }

  private async loadTickers(req: Request, run: Run): Promise<Bars[]> {
    const { autoSymbols, symbols, rank, timeframe, barCountInThousands } = req.body;
    const exchangeSymbols: ExchangeSymbol[] = autoSymbols ? await getAutoSymbols(run, rank) : symbols;
    run.signal.throwIfAborted();

    const newestBarCount: number = 1000 * Number(barCountInThousands); // get last barCountInThousands * 1000 timeframes
    const tickerLoads: Promise<Bars>[] = [];

    for (const exchangeSymbol of exchangeSymbols) {
      tickerLoads.push(this.loadTicker(exchangeSymbol, timeframe, newestBarCount, run.isLive));
    }

    return run.waitForAll(tickerLoads);
  }

  private async loadTicker(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, newestBarCount: number, isLive: boolean): Promise<Bars> {
    const { exchange, symbol } = exchangeSymbol;
    const feed: AlpacaFeed | undefined = isLive && exchange === Exchange.Alpaca ? AlpacaFeed.Iex : exchangeSymbol.feed;
    const description: string = `${exchange} ${symbol}`;
    let bars: Bars;

    try {
      bars = await barHistory.getBars({ exchange, symbol, feed }, timeframe, newestBarCount, isLive);
    } catch (err) {
      if (executionContext.isCancellation(err)) throw err;
      throw new Error(`${description}: ${this.getErrorMessage(err)}`, { cause: err });
    }

    if (!bars.lengthAtIndex) throw new Error(`${description}: no bars`);
    return bars;
  }

  private requireAlpacaCredentials(): void {
    if (!alpaca.hasCredentials()) throw new Error('Alpaca requires both alpaca_api_key and alpaca_api_secret in apps/backend/.env');
  }
}
