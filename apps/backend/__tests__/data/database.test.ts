import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bar, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { BarBlock } from '@interfaces';
import mongoose from 'mongoose';
import { createBarBlocks, createBarsFromBlocks } from '../../src/data/bar-blocks';
import database from '../../src/data/database';
import { createBar, createBars, getRows } from '../bar-helpers';

const { barBlock, barFetchTimes, cmcSymbols } = database as any;

function createRows(firstIndex: number, count: number): Bar[] {
  return Array.from({ length: count }, (_, i) => createBar((firstIndex + i) * 60_000, 100 + firstIndex + i));
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('bar storage', () => {
  it.each([
    { name: 'SIP', feed: AlpacaFeed.Sip },
    { name: 'IEX', feed: AlpacaFeed.Iex },
  ])('writes $name bars in order so a failure cannot leave a gap before the latest bar', async ({ feed }) => {
    jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(null);
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({ upsertedCount: 2 });
    const rows: Bar[] = createRows(0, 1500);

    await database.writeBars('AAPL', Timeframe._1Minute, Exchange.Alpaca, rows, feed);

    const [operations, options]: any[] = bulkWrite.mock.calls[0];
    expect(options.ordered).toBe(true);
    expect(operations.map(({ replaceOne }: any) => replaceOne.upsert)).toEqual([true, true]);

    expect(operations.map(({ replaceOne }: any) => replaceOne.filter)).toEqual([
      { exchange: Exchange.Alpaca, symbol: 'AAPL', feed, timeframe: Timeframe._1Minute, firstOpenTime: 0 },
      { exchange: Exchange.Alpaca, symbol: 'AAPL', feed, timeframe: Timeframe._1Minute, firstOpenTime: 60_000_000 },
    ]);

    const blocks: BarBlock[] = operations.map(({ replaceOne }: any) => replaceOne.replacement);
    expect(blocks.map((block) => [block.feed, block.lastOpenTime])).toEqual([
      [feed, 59_940_000],
      [feed, 89_940_000],
    ]);
    expect(getRows(createBarsFromBlocks({ exchange: Exchange.Alpaca, symbol: 'AAPL', feed }, Timeframe._1Minute, blocks))).toEqual(rows);
  });

  it('fills the newest block before it starts another one', async () => {
    const rows: Bar[] = createRows(0, 1500);
    const [newestBlock]: BarBlock[] = createBarBlocks(createBars(rows.slice(0, 998)));
    const findOne = jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(newestBlock);
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({ modifiedCount: 1, upsertedCount: 1 });

    await database.writeBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, rows.slice(998));

    const filter = { exchange: Exchange.Binance, symbol: 'BTCUSDT', feed: null, timeframe: Timeframe._1Minute };
    expect(findOne).toHaveBeenCalledWith(filter, expect.objectContaining({ sort: { firstOpenTime: -1 } }));

    const [operations]: any[] = bulkWrite.mock.calls[0];
    expect(operations.map(({ replaceOne }: any) => replaceOne.filter)).toEqual([
      { ...filter, firstOpenTime: 0 },
      { ...filter, firstOpenTime: 60_000_000 },
    ]);

    const blocks: BarBlock[] = operations.map(({ replaceOne }: any) => replaceOne.replacement);
    const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
    expect(getRows(createBarsFromBlocks(BTCUSDT, Timeframe._1Minute, blocks))).toEqual(rows);
  });

  it('keeps every bar only once when another download of the same symbol already stored some of the new bars', async () => {
    const rows: Bar[] = createRows(0, 5);
    const [newestBlock]: BarBlock[] = createBarBlocks(createBars(rows.slice(0, 4)));
    jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(newestBlock);
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({ modifiedCount: 1 });

    await database.writeBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, rows.slice(2));

    const [operations]: any[] = bulkWrite.mock.calls[0];
    const blocks: BarBlock[] = operations.map(({ replaceOne }: any) => replaceOne.replacement);
    const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
    expect(getRows(createBarsFromBlocks(BTCUSDT, Timeframe._1Minute, blocks))).toEqual(rows);
  });

  it('writes nothing when there are no new bars', async () => {
    const findOne = jest.spyOn(barBlock.collection, 'findOne');
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite');

    await database.writeBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, []);

    expect(findOne).not.toHaveBeenCalled();
    expect(bulkWrite).not.toHaveBeenCalled();
  });

  it('reads the newest bars in order, from no more blocks than they can be spread over', async () => {
    const rows: Bar[] = createRows(0, 3500);
    const blocks: BarBlock[] = createBarBlocks(createBars(rows));

    const find = jest.spyOn(barBlock.collection, 'find').mockImplementation(((_filter: unknown, { limit }: { limit: number }) => ({
      toArray: async () => [...blocks].reverse().slice(0, limit),
    })) as any);

    const bars: Bars = await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, 2000);

    expect(find).toHaveBeenCalledWith(
      { exchange: Exchange.Binance, symbol: 'BTCUSDT', feed: null, timeframe: Timeframe._1Minute },
      expect.objectContaining({ sort: { firstOpenTime: -1 }, limit: 3 }),
    );

    expect(getRows(bars)).toEqual(rows.slice(-2000));
    expect([bars.exchange, bars.symbol, bars.timeframe]).toEqual([Exchange.Binance, 'BTCUSDT', Timeframe._1Minute]);
  });

  it('deletes the download times of a symbol before its bars, so that no old time can make a new history look complete', async () => {
    const deleteFetchTimes = jest.spyOn(barFetchTimes.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });
    const deleteBars = jest.spyOn(barBlock.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });

    await database.deleteBarHistory('AAPL', Exchange.Alpaca);

    const allFeedsAndTimeframes = { symbol: 'AAPL', exchange: Exchange.Alpaca };
    expect(deleteFetchTimes).toHaveBeenCalledWith(allFeedsAndTimeframes, expect.anything());
    expect(deleteBars).toHaveBeenCalledWith(allFeedsAndTimeframes, expect.anything());
    expect(deleteFetchTimes.mock.invocationCallOrder[0]).toBeLessThan(deleteBars.mock.invocationCallOrder[0]);
  });
});

describe('database migrations', () => {
  const oldBars: any = mongoose.connection.collection('bars');

  function mockOtherMigrations(collectionNames: string[]): void {
    jest.spyOn(process.stdout, 'write').mockReturnValue(true);
    jest.spyOn(mongoose.connection, 'listCollections').mockResolvedValue(collectionNames.map((name) => ({ name })));
    jest.spyOn(cmcSymbols, 'init').mockResolvedValue(cmcSymbols);
    jest.spyOn(cmcSymbols.collection, 'updateMany').mockResolvedValue({ modifiedCount: 0 });
    jest.spyOn(barFetchTimes.collection, 'deleteMany').mockResolvedValue({ deletedCount: 0 });
    jest.spyOn(barFetchTimes.collection, 'updateMany').mockResolvedValue({ modifiedCount: 0 });
    jest.spyOn(oldBars, 'distinct').mockResolvedValue([]);
  }

  it('migrates CMC symbols and legacy SIP feeds, and deletes only old download timestamps', async () => {
    mockOtherMigrations([]);
    const readSymbols = jest.spyOn(oldBars, 'distinct').mockResolvedValue(['AAPL', 'MSFT']);
    const updateBars = jest.spyOn(oldBars, 'updateMany').mockResolvedValue({ modifiedCount: 0 });

    await database.runMigrations();

    expect(cmcSymbols.collection.updateMany).toHaveBeenCalledWith({ tickers: { $exists: true } }, { $rename: { tickers: 'symbols' } });
    expect(barFetchTimes.collection.deleteMany).toHaveBeenCalledWith({ createdAt: { $exists: true } });
    const legacyStocks = { exchange: Exchange.Alpaca, feed: null };
    const setSip = { $set: { feed: AlpacaFeed.Sip } };
    expect(readSymbols).toHaveBeenCalledWith('symbol', legacyStocks);

    expect(updateBars.mock.calls).toEqual([
      [{ ...legacyStocks, symbol: 'AAPL' }, setSip],
      [{ ...legacyStocks, symbol: 'MSFT' }, setSip],
    ]);

    const writeToTerminal = jest.mocked(process.stdout.write);
    const shownPercentages = writeToTerminal.mock.calls.map(([text]: any[]) => text.match(/\d+%/)?.[0]);
    const progressBarRemoved = undefined;
    expect(shownPercentages).toEqual(['0%', '50%', '99%', progressBarRemoved]);
    expect(barFetchTimes.collection.updateMany).toHaveBeenCalledWith(legacyStocks, setSip, expect.anything());
  });

  describe('conversion of single bars to blocks', () => {
    const TICKERS = [
      { exchange: Exchange.Alpaca, symbol: 'AAPL', feed: AlpacaFeed.Iex, timeframe: Timeframe._1Minute },
      { exchange: Exchange.Binance, symbol: 'BTCUSDT', timeframe: Timeframe._1Minute },
    ];

    const DOCUMENTS = createRows(0, 1500).map(({ openTime, prices, volume }) => ({
      openTime,
      openPrice: prices.open,
      closePrice: prices.close + 1,
      highPrice: prices.high + 2,
      lowPrice: prices.low - 1,
      volume,
      numberOfTrades: openTime % 7 ? 5 : null,
    }));

    let storedBlocks: BarBlock[];
    let dropOldBars: jest.Mock<any>;

    function mockCollections(): void {
      mockOtherMigrations(['bars']);
      storedBlocks = [];
      dropOldBars = jest.spyOn(oldBars, 'drop').mockResolvedValue(true) as any;
      jest.spyOn(oldBars, 'createIndex').mockResolvedValue('index');
      jest.spyOn(oldBars, 'aggregate').mockReturnValue({ toArray: async () => TICKERS.map((ticker) => ({ _id: ticker })) });
      jest.spyOn(oldBars, 'find').mockReturnValue({ sort: () => ({ toArray: async () => DOCUMENTS }) });
      jest.spyOn(barBlock, 'init').mockResolvedValue(barBlock);

      jest.spyOn(barBlock.collection, 'deleteMany').mockImplementation(async ({ symbol }: any) => {
        storedBlocks = storedBlocks.filter((block) => block.symbol !== symbol);
      });

      jest.spyOn(barBlock.collection, 'insertMany').mockImplementation(async (blocks: any) => {
        storedBlocks.push(...blocks);
        return { insertedIds: {} };
      });

      jest.spyOn(barBlock.collection, 'find').mockImplementation(({ symbol }: any) => ({
        toArray: async () => storedBlocks.filter((block) => block.symbol === symbol),
      }));
    }

    it('keeps every value of every bar and deletes the single bars afterwards', async () => {
      mockCollections();
      const [unfinishedBlock]: BarBlock[] = createBarBlocks(createBars(createRows(0, 10), TICKERS[0]));
      storedBlocks.push(unfinishedBlock);

      await database.runMigrations();

      const rows: Bar[] = DOCUMENTS.map(({ openTime, openPrice, closePrice, highPrice, lowPrice, volume, numberOfTrades }) => ({
        openTime,
        prices: { open: openPrice, close: closePrice, high: highPrice, low: lowPrice },
        volume,
        tradeCount: numberOfTrades ?? undefined,
        fundingRate: 0,
      }));

      for (const ticker of TICKERS) {
        const blocks: BarBlock[] = storedBlocks.filter((block) => block.symbol === ticker.symbol);
        expect(blocks.map((block) => [block.feed, block.firstOpenTime])).toEqual([
          [ticker.feed, 0],
          [ticker.feed, 60_000_000],
        ]);
        expect(getRows(createBarsFromBlocks(ticker, ticker.timeframe, blocks))).toEqual(rows);
      }

      expect(dropOldBars).toHaveBeenCalledTimes(1);
    });

    it('keeps the single bars when the stored blocks differ from them', async () => {
      mockCollections();

      jest.spyOn(barBlock.collection, 'insertMany').mockImplementation(async (blocks: any) => {
        storedBlocks.push(blocks[0]);
        return { insertedIds: {} };
      });

      await expect(database.runMigrations()).rejects.toThrow('ALPACA AAPL 1m: the converted bars differ from the original bars');
      expect(dropOldBars).not.toHaveBeenCalled();
    });

    it('deletes duplicate bars first', async () => {
      mockCollections();
      const bulkWrite = jest.spyOn(oldBars, 'bulkWrite').mockResolvedValue({});

      const createIndex = jest
        .spyOn(oldBars, 'createIndex')
        .mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: 11000 }))
        .mockResolvedValue('index');

      jest.spyOn(oldBars, 'aggregate').mockReturnValueOnce({ toArray: async () => [{ ids: ['kept', 'duplicate 1', 'duplicate 2'] }] });

      await database.runMigrations();

      expect(bulkWrite).toHaveBeenCalledWith([{ deleteMany: { filter: { _id: { $in: ['duplicate 1', 'duplicate 2'] } } } }]);
      expect(createIndex).toHaveBeenCalledTimes(2);
      expect(dropOldBars).toHaveBeenCalledTimes(1);
    });
  });
});
