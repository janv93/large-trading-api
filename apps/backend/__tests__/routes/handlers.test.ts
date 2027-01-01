import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, StrategyParamRanges, StrategyParams, Timeframe, encodeBars } from '@shared';
import { EventEmitter, once } from 'events';
import { join } from 'path';
import { PassThrough, Writable } from 'stream';
import Strategy from '../../src/strategy';
import { createBarRow, createBars } from '../bar-helpers';

class IdleStrategy extends Strategy {
  public readonly defaultParams: StrategyParams = { size: 2 };
  public readonly defaultAutoParamsRanges: StrategyParamRanges = { size: { min: 1, max: 3, step: 1 } };

  public stepSetSignals(): void {}
}

const ENCODED_BARS: Uint8Array = encodeBars(createBars());
const AAPL: ExchangeSymbol = { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Sip };
const STRATEGY_FILE = 'test-strategy.js';
const strategyModulePath = join(__dirname, '../../src/strategies', STRATEGY_FILE);
const getMostActiveStocks = jest.fn(async (_count: number) => ['SPY', 'AAPL', 'MSFT']);
const getCryptosByMarketCap = jest.fn(async (_rank: number) => ['UNKNOWN', 'BTC', 'ETH']);
const runBacktests = jest.fn(sendTestBars);
let executionContext: any;
let liveClass: any;
let createBacktestPool: jest.Mock<(tickers: Bars[], ...otherArgs: unknown[]) => object>;

async function sendTestBars(_params: StrategyParams | undefined, output: Writable, _autoParamsRanges?: StrategyParamRanges): Promise<void> {
  if (!output.write(ENCODED_BARS)) await once(output, 'drain', { signal: executionContext.signal });
}

function createAaplBars(): Bars {
  return createBars([createBarRow(0, 10)], AAPL, Timeframe._1Hour);
}

function loadHandlers(barHistory: object, hasAlpacaCredentials = true): any {
  jest.doMock('fs', () => ({
    ...jest.requireActual<object>('fs'),
    readdirSync: () => [{ name: STRATEGY_FILE, isDirectory: () => false }],
  }));

  jest.doMock(strategyModulePath, () => ({ __esModule: true, default: IdleStrategy }), { virtual: true });
  createBacktestPool = jest.fn((tickers: Bars[], ..._otherArgs: unknown[]) => ({ runBacktests, tickersAtStart: [...tickers] }));
  jest.doMock('../../src/backtesting/backtest-pool/backtest-pool', () => ({ __esModule: true, default: createBacktestPool }));
  jest.doMock('../../src/exchanges/bar-history', () => ({ __esModule: true, default: barHistory }));
  jest.doMock('../../src/exchanges/kucoin', () => ({ __esModule: true, default: {} }));

  jest.doMock('../../src/exchanges/alpaca', () => ({
    __esModule: true,
    default: { hasCredentials: () => hasAlpacaCredentials, getMostActiveStocks },
  }));

  jest.doMock('../../src/other-apis/coinmarketcap', () => jest.fn(() => ({ getCryptosByMarketCap })));
  jest.doMock('../../src/data/database', () => ({ __esModule: true, default: {} }));
  let handlersClass: any;

  jest.isolateModules(() => {
    const binance = require('../../src/exchanges/binance').default;
    jest.spyOn(binance, 'getPairs').mockResolvedValue(['BTCUSDT', 'ETHUSDT']);
    handlersClass = require('../../src/routes/handlers').default;
    liveClass = require('../../src/backtesting/live/live').default;
    executionContext = require('../../src/execution-context').default;
  });

  return new handlersClass();
}

function createResponse(write: (chunk: Uint8Array) => boolean = () => true) {
  const headers = new Map<string, string>();

  return Object.assign(new PassThrough(), {
    headers,
    setHeader: (name: string, value: string) => headers.set(name, value),
    flushHeaders: jest.fn(),
    write: jest.fn(write),
  });
}

function createRequest(exchange: Exchange, symbol: string, params: StrategyParams = {}): object {
  return {
    body: {
      timeframe: Timeframe._1Hour,
      barCountInThousands: 1,
      commission: 0,
      autoParamsIncludeTradingCosts: false,
      simulateTicks: false,
      strategy: 'idleStrategy',
      params,
      symbols: [exchange === Exchange.Alpaca ? { exchange, symbol, feed: AlpacaFeed.Sip } : { exchange, symbol }],
    },
    headers: {},
  };
}

function createAutoSymbolsRequest(): object {
  return {
    body: {
      strategy: 'idleStrategy',
      autoSymbols: true,
      rank: 1,
      timeframe: Timeframe._1Hour,
      barCountInThousands: 1,
      commission: 0,
      params: {},
    },
    headers: {},
  };
}

function rethrowError(err: Error): never {
  throw err;
}

function startRun(handlers: any, req: object, res: EventEmitter, isLive: boolean, abortController = new AbortController()): Promise<void> {
  Object.assign(res, { locals: { abortController } });
  const handler = isLive ? handlers.startLive : handlers.startBacktest;
  return executionContext.run(abortController.signal, handler, req, res, rethrowError);
}

function stopRun(handlers: any, runId: string | undefined): void {
  const res = { status: jest.fn().mockReturnThis(), end: jest.fn() };
  handlers.stopRun({ params: { runId } }, res);
  expect(res.status).toHaveBeenCalledWith(202);
  expect(res.end).toHaveBeenCalledTimes(1);
}

function runBacktest(
  handlers: any,
  exchange: Exchange,
  symbol: string,
  res: EventEmitter = createResponse(),
  params?: StrategyParams,
): Promise<void> {
  return startRun(handlers, createRequest(exchange, symbol, params), res, false);
}

afterEach(() => {
  runBacktests.mockClear();
  getMostActiveStocks.mockClear();
  getCryptosByMarketCap.mockClear();
  jest.restoreAllMocks();
  jest.dontMock('fs');
  jest.dontMock(strategyModulePath);
  jest.dontMock('../../src/backtesting/backtest-pool/backtest-pool');
  jest.dontMock('../../src/exchanges/bar-history');
  jest.dontMock('../../src/other-apis/coinmarketcap');
  jest.dontMock('../../src/exchanges/kucoin');
  jest.dontMock('../../src/exchanges/alpaca');
  jest.dontMock('../../src/data/database');
});

describe('handlers', () => {
  it('lists the discovered strategy name and defaults without exposing the worker path', () => {
    const handlers = loadHandlers({});
    const json = jest.fn();
    handlers.getStrategies({}, { json });
    expect(json).toHaveBeenCalledWith([
      { name: 'idleStrategy', defaults: { params: { size: 2 }, autoParamsRanges: { size: { min: 1, max: 3, step: 1 } } } },
    ]);
  });

  it('answers a connection request at once and keeps the response open', () => {
    const response = createResponse();
    loadHandlers({}).keepConnectionOpen({}, response);
    expect(response.headers.get('Content-Type')).toBe('text/event-stream');
    expect(response.flushHeaders).toHaveBeenCalledTimes(1);
    expect(response.writableEnded).toBe(false);
  });

  it('allows another run if sending the response headers fails', async () => {
    const handlers = loadHandlers({ getBars: async () => createAaplBars() });
    const res = createResponse();

    res.flushHeaders.mockImplementation(() => {
      throw new Error('Failed to send headers');
    });

    await expect(runBacktest(handlers, Exchange.Binance, 'BTCUSDT', res)).rejects.toThrow('Failed to send headers');
    await runBacktest(handlers, Exchange.Binance, 'BTCUSDT');
    expect(createBacktestPool).toHaveBeenCalledTimes(1);
  });

  it('loads the requested thousands of bars', async () => {
    const getBars = jest.fn(async (..._args: unknown[]) => createAaplBars());
    const handlers = loadHandlers({ getBars });
    const req: any = createRequest(Exchange.Binance, 'BTCUSDT');
    req.body.barCountInThousands = 3;
    await startRun(handlers, req, createResponse(), false);
    expect(getBars).toHaveBeenCalledWith({ exchange: Exchange.Binance, symbol: 'BTCUSDT' }, Timeframe._1Hour, 3000, false);
  });

  it('allows futures without Alpaca credentials and explains why stocks are unavailable', async () => {
    const getBars = jest.fn(async () => createAaplBars());
    const handlers = loadHandlers({ getBars }, false);
    await runBacktest(handlers, Exchange.Binance, 'BTCUSDT');
    const req = { query: { exchange: Exchange.Alpaca } };
    await expect(handlers.getSymbols(req, { json: jest.fn() }, rethrowError)).rejects.toThrow('alpaca_api_key and alpaca_api_secret');
    await expect(runBacktest(handlers, Exchange.Alpaca, 'AAPL')).rejects.toThrow('alpaca_api_key and alpaca_api_secret');
    expect(getBars).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('checks Alpaca credentials before automatic selection (live = %s)', async (isLive) => {
    const handlers = loadHandlers({}, false);
    await expect(startRun(handlers, createAutoSymbolsRequest(), createResponse(), isLive)).rejects.toThrow(
      'alpaca_api_key and alpaca_api_secret',
    );

    expect(getMostActiveStocks).not.toHaveBeenCalled();
    expect(getCryptosByMarketCap).not.toHaveBeenCalled();
  });

  it('selects ranked stocks, indices and available crypto pairs for automatic backtests', async () => {
    const getBars = jest.fn(async (_exchangeSymbol: ExchangeSymbol) => createAaplBars());
    const handlers = loadHandlers({ getBars });
    await startRun(handlers, createAutoSymbolsRequest(), createResponse(), false);
    expect(getMostActiveStocks).toHaveBeenCalledWith(5);
    expect(getCryptosByMarketCap).toHaveBeenCalledWith(1);
    const symbols = getBars.mock.calls.map(([exchangeSymbol]) => exchangeSymbol);
    expect(symbols).toEqual([
      { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Sip },
      { exchange: Exchange.Alpaca, symbol: 'SPY', feed: AlpacaFeed.Sip },
      { exchange: Exchange.Alpaca, symbol: 'QQQ', feed: AlpacaFeed.Sip },
      { exchange: Exchange.Alpaca, symbol: 'IWM', feed: AlpacaFeed.Sip },
      { exchange: Exchange.Alpaca, symbol: 'DAX', feed: AlpacaFeed.Sip },
      { exchange: Exchange.Binance, symbol: 'BTCUSDT' },
    ]);
  });

  it('selects a crypto pair only once when different coins have the same symbol', async () => {
    getCryptosByMarketCap.mockResolvedValueOnce(['BTC', 'BTC', 'ETH']);
    const getBars = jest.fn(async (_exchangeSymbol: ExchangeSymbol) => createAaplBars());
    const handlers = loadHandlers({ getBars });
    const req: any = createAutoSymbolsRequest();
    req.body.rank = 2;

    await startRun(handlers, req, createResponse(), false);

    const pairs = getBars.mock.calls.map(([exchangeSymbol]) => exchangeSymbol).filter(({ exchange }) => exchange === Exchange.Binance);
    expect(pairs.map(({ symbol }) => symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
  });

  it.each([false, true])('uses IEX for live stocks (autoSymbols = %s)', async (autoSymbols) => {
    const getBars = jest.fn(async (_exchangeSymbol: ExchangeSymbol) => createAaplBars());
    const handlers = loadHandlers({ getBars });
    jest.spyOn(liveClass.prototype, 'run').mockResolvedValue(undefined);
    const req = autoSymbols ? createAutoSymbolsRequest() : createRequest(Exchange.Alpaca, 'AAPL');

    await startRun(handlers, req, createResponse(), true);

    const symbols = getBars.mock.calls.map(([exchangeSymbol]) => exchangeSymbol);
    expect(symbols).toContainEqual({ exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Iex });
  });

  function startRunWithPendingWrite(live: boolean) {
    let finishWrite!: () => void;
    let failWrite!: (err: Error) => void;

    const write = new Promise<void>((resolve, reject) => {
      finishWrite = resolve;
      failWrite = reject;
    });

    const downloadCancelled = jest.fn();

    const barHistory = {
      getBars: async ({ symbol }: ExchangeSymbol) => {
        if (symbol === 'AAPL') {
          await write;
          return createAaplBars();
        }

        const signal = executionContext.signal;
        await new Promise<void>((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        downloadCancelled();
        throw signal.reason;
      },
    };

    const handlers = loadHandlers(barHistory);
    const req: any = createRequest(Exchange.Alpaca, 'AAPL');
    req.body.symbols.push({ exchange: Exchange.Alpaca, symbol: 'MSFT', feed: AlpacaFeed.Sip });
    const res = createResponse();
    const running = startRun(handlers, req, res, live);
    expect(res.headers.get('X-Run-Id')).toBeTruthy();
    expect(res.headers.get('Access-Control-Expose-Headers')).toBe('X-Run-Id');
    expect(res.flushHeaders).toHaveBeenCalledTimes(1);
    return { handlers, res, running, runId: res.headers.get('X-Run-Id'), downloadCancelled, finishWrite, failWrite };
  }

  it.each([false, true])('cancels downloads and waits for pending writes before releasing the run (live = %s)', async (live) => {
    const { handlers, res, running, runId, downloadCancelled, finishWrite } = startRunWithPendingWrite(live);
    await new Promise((resolve) => setImmediate(resolve));
    stopRun(handlers, 'previous-run');
    await new Promise((resolve) => setImmediate(resolve));
    expect(downloadCancelled).not.toHaveBeenCalled();
    stopRun(handlers, runId);
    await new Promise((resolve) => setImmediate(resolve));
    expect(downloadCancelled).toHaveBeenCalledTimes(1);
    await expect(runBacktest(handlers, Exchange.Alpaca, 'AAPL')).rejects.toThrow('Another run is still active');
    finishWrite();
    await running;
    expect(res.write).not.toHaveBeenCalled();
    expect(createBacktestPool).not.toHaveBeenCalled();
    await runBacktest(handlers, Exchange.Alpaca, 'AAPL');
    expect(createBacktestPool).toHaveBeenCalledTimes(1);
  });

  it('reports a write failure even if another symbol was cancelled first', async () => {
    const { handlers, running, runId, failWrite } = startRunWithPendingWrite(false);
    await new Promise((resolve) => setImmediate(resolve));
    stopRun(handlers, runId);
    await new Promise((resolve) => setImmediate(resolve));
    failWrite(new Error('database write failed'));
    await expect(running).rejects.toThrow('ALPACA AAPL: database write failed');
  });

  it('cancels the other downloads on failure and keeps the original error', async () => {
    const { running, failWrite, downloadCancelled } = startRunWithPendingWrite(false);
    await new Promise((resolve) => setImmediate(resolve));
    failWrite(new Error('database write failed'));
    await expect(running).rejects.toThrow('ALPACA AAPL: database write failed');
    expect(downloadCancelled).toHaveBeenCalledTimes(1);
  });

  it('names the symbol and the exchange answer when its bars cannot be downloaded', async () => {
    const barHistory = {
      getBars: async (): Promise<Bars> => {
        throw Object.assign(new Error('Request failed with status code 400'), {
          response: { data: { code: -1121, msg: 'Invalid symbol.' } },
        });
      },
    };

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers(barHistory);

    await expect(runBacktest(handlers, Exchange.Binance, 'BTCUSDX')).rejects.toThrow('BINANCE BTCUSDX: Invalid symbol.');
  });

  it('fails for a symbol without bars instead of leaving it out', async () => {
    const barHistory = { getBars: async (): Promise<Bars> => createBars([], AAPL) };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers(barHistory);

    await expect(runBacktest(handlers, Exchange.Alpaca, 'NOTAREALSYMBOL')).rejects.toThrow('ALPACA NOTAREALSYMBOL: no bars');
  });

  it('names an unknown strategy before downloading any bars', async () => {
    const getBars = jest.fn(async (): Promise<Bars> => createAaplBars());
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers({ getBars });

    const req: any = createRequest(Exchange.Alpaca, 'AAPL');
    req.body.strategy = 'unknown';
    await expect(startRun(handlers, req, createResponse(), false)).rejects.toThrow('invalid strategy unknown');
    expect(getBars).not.toHaveBeenCalled();
  });

  it('does not start loading bars if Stop was pressed while selecting symbols', async () => {
    const getBars = jest.fn(async () => createAaplBars());
    const handlers = loadHandlers({ getBars });
    const res = createResponse();
    const backtest = startRun(handlers, createAutoSymbolsRequest(), res, false);
    stopRun(handlers, res.headers.get('X-Run-Id'));
    await backtest;
    expect(res.write).not.toHaveBeenCalled();
    expect(getBars).not.toHaveBeenCalled();
  });

  it('stops when the client disconnects while the backtest waits to send bars', async () => {
    const barHistory = { getBars: async (): Promise<Bars> => createAaplBars() };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers(barHistory);

    const abortController = new AbortController();

    const res = createResponse(() => {
      setImmediate(() => abortController.abort());
      return false;
    });

    await startRun(handlers, createRequest(Exchange.Alpaca, 'AAPL'), res, false, abortController);
    expect(res.write).toHaveBeenCalledTimes(1);
  });

  it('ends the response cleanly when Stop interrupts a backtest waiting to send bars', async () => {
    const handlers = loadHandlers({ getBars: async () => createAaplBars() });

    const res = createResponse(() => false);
    const running = runBacktest(handlers, Exchange.Alpaca, 'AAPL', res);
    await new Promise((resolve) => setImmediate(resolve));
    expect(res.write).toHaveBeenCalledWith(ENCODED_BARS);
    stopRun(handlers, res.headers.get('X-Run-Id'));
    await running;
    expect(res.write).toHaveBeenCalledTimes(1);
  });

  it('backtests the bars with the strategy and the params sent by the client and sends the result', async () => {
    const barHistory = { getBars: async (): Promise<Bars> => createAaplBars() };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers(barHistory);
    const write = jest.fn((_encodedBars: Uint8Array): boolean => true);

    const res = createResponse(write);
    await runBacktest(handlers, Exchange.Alpaca, 'AAPL', res, { size: 7 });
    expect(createBacktestPool).toHaveBeenCalledWith(expect.any(Array), strategyModulePath, 0, false, false);
    expect(createBacktestPool.mock.results[0].value).toMatchObject({ tickersAtStart: [createAaplBars()] });
    expect(runBacktests).toHaveBeenCalledWith({ size: 7 }, res, undefined);
    expect(write).toHaveBeenCalledWith(ENCODED_BARS);
  });

  it.each([false, true])(
    'passes the auto params ranges and whether to include trading costs (%s) to the backtest pool',
    async (includeTradingCosts) => {
      const barHistory = { getBars: async (): Promise<Bars> => createAaplBars() };
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      const handlers = loadHandlers(barHistory);
      const req: any = createRequest(Exchange.Alpaca, 'AAPL');
      delete req.body.params;
      req.body.autoParamsRanges = { size: { min: 1, max: 3, step: 1 } };
      req.body.autoParamsIncludeTradingCosts = includeTradingCosts;

      const res = createResponse();
      await startRun(handlers, req, res, false);
      expect(runBacktests).toHaveBeenCalledWith(undefined, res, req.body.autoParamsRanges);
      expect(createBacktestPool).toHaveBeenCalledWith(expect.any(Array), strategyModulePath, 0, includeTradingCosts, false);
    },
  );

  it.each([true, false])('tells the backtest pool whether to simulate ticks: %s', async (simulateTicks) => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers({ getBars: async (): Promise<Bars> => createAaplBars() });
    const req: any = createRequest(Exchange.Alpaca, 'AAPL');
    req.body.simulateTicks = simulateTicks;
    await startRun(handlers, req, createResponse(), false);
    expect(createBacktestPool).toHaveBeenCalledWith(expect.any(Array), strategyModulePath, 0, false, simulateTicks);
  });

  it('lets go of the bars once the backtest pool has its own copy, so they do not take up memory during the run', async () => {
    const barHistory = { getBars: async (): Promise<Bars> => createAaplBars() };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers(barHistory);

    await runBacktest(handlers, Exchange.Alpaca, 'AAPL');
    expect(createBacktestPool.mock.calls[0][0]).toEqual([]);
  });

  it('starts live with the params sent by the client', async () => {
    const barHistory = { getBars: async (): Promise<Bars> => createAaplBars() };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const handlers = loadHandlers(barHistory);
    const run = jest.spyOn(liveClass.prototype, 'run').mockResolvedValue(undefined);
    const res: EventEmitter = createResponse(() => true);

    await startRun(handlers, createRequest(Exchange.Alpaca, 'AAPL', { size: 7 }), res, true);
    expect(run).toHaveBeenCalledWith([createAaplBars()], strategyModulePath, { size: 7 }, 0, res);
  });
});
