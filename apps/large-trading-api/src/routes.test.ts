import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';
import { EventEmitter } from 'events';

function loadRoutes(binance: object, alpaca: object): any {
  jest.doMock('./exchanges/binance', () => ({ __esModule: true, default: binance }));
  jest.doMock('./exchanges/kucoin', () => ({ __esModule: true, default: {} }));
  jest.doMock('./exchanges/alpaca', () => ({ __esModule: true, default: alpaca }));
  jest.doMock('./data/database', () => ({ __esModule: true, default: {} }));
  let Routes: any;

  jest.isolateModules(() => {
    Routes = require('./routes').default;
  });

  return new Routes();
}

function createResponse(write: () => boolean): EventEmitter {
  return Object.assign(new EventEmitter(), { setHeader: () => undefined, write });
}

function runBacktest(routes: any, exchange: Exchange, symbol: string, res: EventEmitter = createResponse(() => true)): Promise<void> {
  const req = {
    body: {
      timeframe: Timeframe._1Hour,
      times: 1,
      commission: 0,
      strategy: { strategy: 'test', config: {} },
      symbols: [{ exchange, symbol }],
    },
    headers: {},
  };

  return routes.backtest(req, res);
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

    await expect(runBacktest(routes, Exchange.Binance, 'BTCUSDX')).rejects.toThrow('BINANCE BTCUSDX: Invalid symbol.');
  });

  it('fails for a symbol without bars instead of leaving it out', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);

    await expect(runBacktest(routes, Exchange.Alpaca, 'NOTAREALSYMBOL')).rejects.toThrow('ALPACA NOTAREALSYMBOL: no bars');
  });

  it('stops when the client disconnects while the backtest waits to send bars', async () => {
    const bar: Bar = {
      symbol: 'AAPL',
      exchange: Exchange.Alpaca,
      timeframe: Timeframe._1Hour,
      times: { open: 0 },
      prices: { open: 10, high: 10, low: 10, close: 10 },
      volume: 100,
      fundingRate: 0,
      backtest: { signals: [] },
    };

    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [bar] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);
    routes.strategies.test = { stepSetSignals: async (): Promise<void> => undefined };

    const res: EventEmitter = createResponse(() => {
      setImmediate(() => res.emit('close'));
      return false;
    });

    await expect(runBacktest(routes, Exchange.Alpaca, 'AAPL', res)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
