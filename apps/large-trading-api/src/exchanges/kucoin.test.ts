import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Timeframe } from '@shared';

const existingContract = { code: '200000', data: { symbol: 'XBTUSDTM' } };
let contractAnswer: unknown;
let barsAnswer: unknown;
let fundingAnswer: unknown;

function getAnswer(url: string): unknown {
  if (url.includes('/contracts/')) return contractAnswer;
  if (url.includes('/kline/')) return barsAnswer;
  return fundingAnswer;
}

const get = jest.fn(async (url: string): Promise<{ data: unknown }> => {
  const answer: unknown = getAnswer(url);
  if (answer instanceof Error) throw answer;
  return { data: answer };
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('axios');
  jest.dontMock('../data/database');
});

describe('kucoin errors', () => {
  let kucoin: any;

  beforeEach(() => {
    contractAnswer = existingContract;
    barsAnswer = { code: '200000', data: [] };
    fundingAnswer = { code: '200000', data: null };
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));
    jest.doMock('../data/database', () => ({ __esModule: true, default: { readLatestFundingPaymentTimes: async () => [] } }));

    jest.isolateModules(() => {
      kucoin = require('./kucoin').default;
    });
  });

  it('treats only a contract that does not exist as an invalid symbol', async () => {
    const isExistingSymbolValid: boolean = await kucoin.isValidSymbol('XBTUSDTM');
    contractAnswer = { code: '404000', msg: 'The contract information you requested does not exist.' };
    const isMissingSymbolValid: boolean = await kucoin.isValidSymbol('NOTAREALM');

    expect([isExistingSymbolValid, isMissingSymbolValid]).toEqual([true, false]);
  });

  it('fails when the symbol cannot be checked', async () => {
    contractAnswer = new Error('network down');

    await expect(kucoin.isValidSymbol('XBTUSDTM')).rejects.toThrow('network down');
  });

  it('fails for a symbol that does not exist', async () => {
    contractAnswer = { code: '404000', msg: 'The contract information you requested does not exist.' };

    await expect(kucoin.getBarsFromStartUntilNow('NOTAREALM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow('Invalid symbol');
  });

  it('fails when the exchange reports an error inside a successful answer for bars', async () => {
    barsAnswer = { code: '400100', msg: 'Parameter error' };

    await expect(kucoin.getBarsFromStartUntilNow('XBTUSDTM', Date.now() - 60_000, Timeframe._1Minute)).rejects.toThrow(
      '400100 Parameter error',
    );
  });

  it('fails when the exchange reports an error inside a successful answer for funding', async () => {
    fundingAnswer = { code: '404000', msg: 'This contract does not exist.' };
    jest.useFakeTimers({ now: Date.UTC(2026, 2, 1, 8, 1) });

    await expect(kucoin.getFundingRate('XBTUSDTM', Date.UTC(2026, 2, 1, 8), Timeframe._1Minute)).rejects.toThrow(
      '404000 This contract does not exist.',
    );
  });
});
