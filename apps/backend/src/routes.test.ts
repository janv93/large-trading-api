import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, StrategyParamRanges, StrategyParams, Timeframe } from '@shared';
import { EventEmitter } from 'events';
import Strategy from './strategy';

class IdleStrategy extends Strategy {
  public readonly defaultParams: StrategyParams = {};
  public readonly defaultAutoParamsRanges: StrategyParamRanges = {};

  public stepSetSignals(): void {}
}

const BARS_LINE: Uint8Array = new TextEncoder().encode('[]\n');
let clientDisconnect: any;
let createBacktestPool: jest.Mock<(tickers: Bar[][], ...otherArgs: unknown[]) => object>;
let serializeBacktests: jest.Mock<(params: StrategyParams) => AsyncGenerator<Uint8Array>>;

function loadRoutes(binance: object, alpaca: object): any {
  serializeBacktests = jest.fn(async function* (_params: StrategyParams): AsyncGenerator<Uint8Array> {
    yield BARS_LINE;
  });

  createBacktestPool = jest.fn((tickers: Bar[][], ..._otherArgs: unknown[]) => ({ serializeBacktests, tickersAtStart: [...tickers] }));
  jest.doMock('./backtesting/backtest-pool/backtest-pool', () => ({ __esModule: true, default: createBacktestPool }));
  jest.doMock('./exchanges/binance', () => ({ __esModule: true, default: binance }));
  jest.doMock('./exchanges/kucoin', () => ({ __esModule: true, default: {} }));
  jest.doMock('./exchanges/alpaca', () => ({ __esModule: true, default: alpaca }));
  jest.doMock('./data/database', () => ({ __esModule: true, default: {} }));
  let routesClass: any;

  jest.isolateModules(() => {
    routesClass = require('./routes').default;
    clientDisconnect = require('./client-disconnect').default;
  });

  return new routesClass();
}

function createResponse(write: (chunk: Uint8Array) => boolean): EventEmitter {
  return Object.assign(new EventEmitter(), { setHeader: () => undefined, write });
}

function createRequest(exchange: Exchange, symbol: string, params: StrategyParams = {}): object {
  return {
    body: {
      timeframe: Timeframe._1Hour,
      times: 1,
      commission: 0,
      strategy: 'test',
      params,
      symbols: [{ exchange, symbol }],
    },
    headers: {},
  };
}

function runBacktest(
  routes: any,
  exchange: Exchange,
  symbol: string,
  res: EventEmitter = createResponse(() => true),
  params?: StrategyParams,
): Promise<void> {
  return routes.backtest(createRequest(exchange, symbol, params), res);
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.dontMock('./backtesting/backtest-pool/backtest-pool');
  jest.dontMock('./exchanges/binance');
  jest.dontMock('./exchanges/kucoin');
  jest.dontMock('./exchanges/alpaca');
  jest.dontMock('./data/database');
});

describe('routes', () => {
  it('names the symbol and the exchange answer when its bars cannot be downloaded', async () => {
    const binance = {
      getBars: async (): Promise<Bar[]> => {
        throw Object.assign(new Error('Request failed with status code 400'), {
          response: { data: { code: -1121, msg: 'Invalid symbol.' } },
        });
      },
    };

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes(binance, {});
    routes.strategies.test = new IdleStrategy();

    await expect(runBacktest(routes, Exchange.Binance, 'BTCUSDX')).rejects.toThrow('BINANCE BTCUSDX: Invalid symbol.');
  });

  it('fails for a symbol without bars instead of leaving it out', async () => {
    const alpaca = { getBars: async (): Promise<Bar[]> => [] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = new IdleStrategy();

    await expect(runBacktest(routes, Exchange.Alpaca, 'NOTAREALSYMBOL')).rejects.toThrow('ALPACA NOTAREALSYMBOL: no bars');
  });

  it('names an unknown strategy before downloading any bars', async () => {
    const getBars = jest.fn(async (): Promise<Bar[]> => [createBar(0)]);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, { getBars });

    await expect(runBacktest(routes, Exchange.Alpaca, 'AAPL')).rejects.toThrow('invalid strategy test');
    expect(getBars).not.toHaveBeenCalled();
  });

  it('stops when the client disconnects while the backtest waits to send bars', async () => {
    const alpaca = { getBars: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = new IdleStrategy();
    const abortController = new AbortController();

    const res: EventEmitter = createResponse(() => {
      setImmediate(() => abortController.abort());
      return false;
    });

    const backtest: Promise<void> = clientDisconnect.run(abortController.signal, () => runBacktest(routes, Exchange.Alpaca, 'AAPL', res));
    await expect(backtest).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('backtests the bars with the strategy and the params sent by the client and sends the result', async () => {
    const alpaca = { getBars: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = new IdleStrategy();
    routes.strategyModulePaths.test = 'test-strategy.js';
    const write = jest.fn((_barsLine: Uint8Array): boolean => true);

    await runBacktest(routes, Exchange.Alpaca, 'AAPL', createResponse(write), { size: 7 });
    expect(createBacktestPool).toHaveBeenCalledWith(expect.any(Array), 'test-strategy.js', 0, expect.any(Function));
    expect(createBacktestPool.mock.results[0].value).toMatchObject({ tickersAtStart: [[createBar(0)]] });
    expect(serializeBacktests).toHaveBeenCalledWith({ size: 7 });
    expect(write).toHaveBeenCalledWith(BARS_LINE);
  });

  it('backtests with the best params found by auto params instead of the params sent by the client', async () => {
    const alpaca = { getBars: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = new IdleStrategy();
    const getBestParams = jest.spyOn(routes.autoParams, 'getBestParams').mockResolvedValue({ size: 3 });
    const req: any = createRequest(Exchange.Alpaca, 'AAPL', { size: 7 });
    req.body.autoParamsRanges = { size: { min: 1, max: 3, step: 1 } };

    await routes.backtest(
      req,
      createResponse(() => true),
    );
    expect(getBestParams).toHaveBeenCalledWith(createBacktestPool.mock.results[0].value, req.body.autoParamsRanges);
    expect(serializeBacktests).toHaveBeenCalledWith({ size: 3 });
  });

  it('lets go of the bars once the backtest pool has its own copy, so they do not take up memory during the run', async () => {
    const alpaca = { getBars: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = new IdleStrategy();

    await runBacktest(routes, Exchange.Alpaca, 'AAPL');
    expect(createBacktestPool.mock.calls[0][0]).toEqual([]);
  });

  it('starts live with the params sent by the client', async () => {
    const alpaca = { getBars: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = new IdleStrategy();
    routes.strategyModulePaths.test = 'test-strategy.js';
    const run = jest.spyOn(routes.live, 'run').mockResolvedValue(undefined);
    const res: EventEmitter = createResponse(() => true);

    await routes.handleLive(createRequest(Exchange.Alpaca, 'AAPL', { size: 7 }), res);
    expect(run).toHaveBeenCalledWith([[createBar(0)]], 'test-strategy.js', { size: 7 }, 0, expect.any(Function));
  });
});

function createBar(openTime: number): Bar {
  return {
    symbol: 'AAPL',
    exchange: Exchange.Alpaca,
    timeframe: Timeframe._1Hour,
    times: { open: openTime },
    prices: { open: 10, high: 10, low: 10, close: 10 },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}
