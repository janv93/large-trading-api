import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, StrategyParams, Timeframe } from '@shared';
import { EventEmitter } from 'events';

let clientDisconnect: any;

function loadRoutes(binance: object, alpaca: object): any {
  jest.doMock('./exchanges/binance', () => ({ __esModule: true, default: binance }));
  jest.doMock('./exchanges/kucoin', () => ({ __esModule: true, default: {} }));
  jest.doMock('./exchanges/alpaca', () => ({ __esModule: true, default: alpaca }));
  jest.doMock('./data/database', () => ({ __esModule: true, default: {} }));
  let Routes: any;

  jest.isolateModules(() => {
    Routes = require('./routes').default;
    clientDisconnect = require('./client-disconnect').default;
  });

  return new Routes();
}

function createResponse(write: () => boolean): EventEmitter {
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
  jest.dontMock('./exchanges/binance');
  jest.dontMock('./exchanges/kucoin');
  jest.dontMock('./exchanges/alpaca');
  jest.dontMock('./data/database');
});

describe('routes', () => {
  it('names the symbol and the exchange answer when its bars cannot be downloaded', async () => {
    const binance = {
      initBarsDatabase: async (): Promise<Bar[]> => {
        throw Object.assign(new Error('Request failed with status code 400'), {
          response: { data: { code: -1121, msg: 'Invalid symbol.' } },
        });
      },
    };

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes(binance, {});
    routes.strategies.test = { stepSetSignals: async (): Promise<void> => undefined };

    await expect(runBacktest(routes, Exchange.Binance, 'BTCUSDX')).rejects.toThrow('BINANCE BTCUSDX: Invalid symbol.');
  });

  it('fails for a symbol without bars instead of leaving it out', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = { stepSetSignals: async (): Promise<void> => undefined };

    await expect(runBacktest(routes, Exchange.Alpaca, 'NOTAREALSYMBOL')).rejects.toThrow('ALPACA NOTAREALSYMBOL: no bars');
  });

  it('names an unknown strategy before downloading any bars', async () => {
    const initBarsDatabase = jest.fn(async (): Promise<Bar[]> => [createBar(0)]);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, { initBarsDatabase });

    await expect(runBacktest(routes, Exchange.Alpaca, 'AAPL')).rejects.toThrow('invalid strategy test');
    expect(initBarsDatabase).not.toHaveBeenCalled();
  });

  it('stops when the client disconnects while the backtest waits to send bars', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = { stepSetSignals: async (): Promise<void> => undefined };
    const abortController = new AbortController();

    const res: EventEmitter = createResponse(() => {
      setImmediate(() => abortController.abort());
      return false;
    });

    const backtest: Promise<void> = clientDisconnect.run(abortController.signal, () => runBacktest(routes, Exchange.Alpaca, 'AAPL', res));
    await expect(backtest).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('stops the strategy in the middle of its bars when the client disconnects', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [createBar(0), createBar(1), createBar(2)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    const abortController = new AbortController();

    const stepSetSignals = jest.fn((_bars: Bar[], _state: any, _config: any): void => {
      abortController.abort();
    });

    routes.strategies.test = { stepSetSignals };

    const backtest: Promise<void> = clientDisconnect.run(abortController.signal, () => runBacktest(routes, Exchange.Alpaca, 'AAPL'));
    await expect(backtest).rejects.toMatchObject({ name: 'AbortError' });
    expect(stepSetSignals).toHaveBeenCalledTimes(1);
  });

  it('runs the backtest with the params sent by the client', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    const stepSetSignals = jest.fn((_bars: Bar[], _state: any, _params: StrategyParams): void => undefined);
    routes.strategies.test = { stepSetSignals };
    const res: EventEmitter = createResponse(() => true);

    await runBacktest(routes, Exchange.Alpaca, 'AAPL', res, { size: 7 });
    expect(stepSetSignals).toHaveBeenCalledWith(expect.any(Array), {}, { size: 7 });
  });

  it('starts live with the params sent by the client', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [createBar(0)] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = { stepSetSignals: async (): Promise<void> => undefined };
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
