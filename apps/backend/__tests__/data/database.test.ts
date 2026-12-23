import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import mongoose from 'mongoose';
import database from '../../src/data/database';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('bar storage', () => {
  it.each([
    { name: 'SIP', feed: AlpacaFeed.Sip },
    { name: 'IEX', feed: AlpacaFeed.Iex },
  ])('writes $name bars in order so a failure cannot leave a gap before the latest bar', async ({ feed }) => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const collection = (database as any).bar.collection;
    const bulkWrite = jest.spyOn(collection, 'bulkWrite').mockResolvedValue({ upsertedCount: 2 });

    const bars: Bar[] = [0, 60_000].map((open: number) => ({
      symbol: 'AAPL',
      exchange: Exchange.Alpaca,
      timeframe: Timeframe._1Minute,
      feed,
      times: { open },
      prices: { open: 1, high: 1, low: 1, close: 1 },
      volume: 1,
      fundingRate: 0,
      backtest: { signals: [] },
    }));

    await database.writeBars(bars);
    const [operations, options]: any[] = bulkWrite.mock.calls[0];
    expect(options.ordered).toBe(true);
    expect(operations.map((operation: any) => operation.updateOne.filter.openTime)).toEqual([0, 60_000]);

    expect(operations[0].updateOne.filter).toEqual({
      exchange: Exchange.Alpaca,
      symbol: 'AAPL',
      feed,
      timeframe: Timeframe._1Minute,
      openTime: 0,
    });

    expect(operations[0].updateOne.update.$setOnInsert).not.toHaveProperty('feed');
  });

  it('deletes the download times of a symbol before its bars, so that no old time can make a new history look complete', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { bar, barFetchTimes } = database as any;
    const deleteFetchTimes = jest.spyOn(barFetchTimes.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });
    const deleteBars = jest.spyOn(bar.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });

    await database.deleteBarHistory('AAPL', Exchange.Alpaca);

    const allFeedsAndTimeframes = { symbol: 'AAPL', exchange: Exchange.Alpaca };
    expect(deleteFetchTimes).toHaveBeenCalledWith(allFeedsAndTimeframes, expect.anything());
    expect(deleteBars).toHaveBeenCalledWith(allFeedsAndTimeframes, expect.anything());
    expect(deleteFetchTimes.mock.invocationCallOrder[0]).toBeLessThan(deleteBars.mock.invocationCallOrder[0]);
  });
});

describe('database migrations', () => {
  it('creates bar indexes, migrates CMC symbols and legacy SIP feeds, and deletes only old download timestamps', async () => {
    const { bar, cmcSymbols, barFetchTimes } = database as any;
    const createIndexes = jest.spyOn(bar, 'createIndexes').mockResolvedValue([]);
    jest.spyOn(cmcSymbols, 'init').mockResolvedValue(cmcSymbols);
    jest.spyOn(mongoose.connection, 'listCollections').mockResolvedValue([]);
    const updateMany = jest.spyOn(cmcSymbols.collection, 'updateMany').mockResolvedValue({ modifiedCount: 0 });
    const deleteMany = jest.spyOn(barFetchTimes.collection, 'deleteMany').mockResolvedValue({ deletedCount: 0 });
    const readSymbols = jest.spyOn(bar.collection, 'distinct').mockResolvedValue(['AAPL', 'MSFT']);
    const writeToTerminal = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
    const updateBars = jest.spyOn(bar.collection, 'updateMany').mockResolvedValue({ modifiedCount: 0 });
    const updateFetchTimes = jest.spyOn(barFetchTimes.collection, 'updateMany').mockResolvedValue({ modifiedCount: 0 });

    await database.runMigrations();

    expect(createIndexes).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({ tickers: { $exists: true } }, { $rename: { tickers: 'symbols' } });
    expect(deleteMany).toHaveBeenCalledWith({ createdAt: { $exists: true } });
    const legacyStocks = { exchange: Exchange.Alpaca, feed: null };
    const setSip = { $set: { feed: AlpacaFeed.Sip } };
    expect(readSymbols).toHaveBeenCalledWith('symbol', legacyStocks, expect.anything());

    expect(updateBars.mock.calls.map(([filter, update]: any[]) => [filter, update])).toEqual([
      [{ ...legacyStocks, symbol: 'AAPL' }, setSip],
      [{ ...legacyStocks, symbol: 'MSFT' }, setSip],
    ]);

    const shownPercentages = writeToTerminal.mock.calls.map(([text]: any[]) => text.match(/\d+%/)?.[0]);
    const progressBarRemoved = undefined;
    expect(shownPercentages).toEqual(['0%', '50%', '99%', progressBarRemoved]);
    expect(updateFetchTimes).toHaveBeenCalledWith(legacyStocks, setSip, expect.anything());
  });
});
