import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';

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

function runBacktest(routes: any, exchange: Exchange, symbol: string): Promise<void> {
  const req = {
    body: { timeframe: Timeframe._1Hour, times: 1, commission: 0, strategy: {}, symbols: [{ exchange, symbol }] },
    headers: {},
  };

  const res = { setHeader: () => undefined, write: () => true };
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

    await expect(runBacktest(routes, Exchange.Binance, 'BTCUSDX')).rejects.toThrow(
      'BINANCE BTCUSDX: {"code":-1121,"msg":"Invalid symbol."}',
    );
  });

  it('fails for a symbol without bars instead of leaving it out', async () => {
    const alpaca = { initBarsDatabase: async (): Promise<Bar[]> => [] };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const routes = loadRoutes({}, alpaca);

    await expect(runBacktest(routes, Exchange.Alpaca, 'NOTAREALSYMBOL')).rejects.toThrow('ALPACA NOTAREALSYMBOL: no bars');
  });
});
