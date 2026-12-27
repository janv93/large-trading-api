import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { BarBlock } from '@interfaces';
import { clock } from '@utils';
import mongoose from 'mongoose';
import { createBarBlocks, createBarsFromBlocks } from '../../src/data/bar-blocks';
import database from '../../src/data/database';
import { createBarRow, createBars, getRows } from '../bar-helpers';

const { appConfig, barBlock, barFetchTimes, cmcSymbols } = database as any;

function createRows(firstIndex: number, count: number): any[] {
  return Array.from({ length: count }, (_, i) => createBarRow((firstIndex + i) * 60_000, 100 + firstIndex + i));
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
    const rows: any[] = createRows(0, 1500);

    await database.writeBars(createBars(rows, { exchange: Exchange.Alpaca, symbol: 'AAPL', feed }));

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
    const rows: any[] = createRows(0, 1500);
    const [newestBlock]: BarBlock[] = createBarBlocks(createBars(rows.slice(0, 998)));
    const findOne = jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(newestBlock);
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({ modifiedCount: 1, upsertedCount: 1 });

    await database.writeBars(createBars(rows.slice(998)));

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
    const rows: any[] = createRows(0, 5);
    const storedRows: any[] = rows.slice(1, 4);
    const [newestBlock]: BarBlock[] = createBarBlocks(createBars(storedRows));
    jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(newestBlock);
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({ modifiedCount: 1 });

    const downloadedRows: any[] = rows.map((row) => ({ ...row, volume: 1 }));
    await database.writeBars(createBars(downloadedRows));

    const [operations]: any[] = bulkWrite.mock.calls[0];
    const blocks: BarBlock[] = operations.map(({ replaceOne }: any) => replaceOne.replacement);
    const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
    expect(getRows(createBarsFromBlocks(BTCUSDT, Timeframe._1Minute, blocks))).toEqual([...storedRows, downloadedRows[4]]);
  });

  it('writes nothing when there are no new bars', async () => {
    const findOne = jest.spyOn(barBlock.collection, 'findOne');
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite');

    await database.writeBars(createBars());

    expect(findOne).not.toHaveBeenCalled();
    expect(bulkWrite).not.toHaveBeenCalled();
  });

  function mockStoredBars(rows: any[]): any {
    const blocks: BarBlock[] = createBarBlocks(createBars(rows));

    return jest.spyOn(barBlock.collection, 'find').mockImplementation(((_filter: unknown, { limit }: { limit: number }) => ({
      toArray: async () => [...blocks].reverse().slice(0, limit),
    })) as any);
  }

  it('reads the newest bars in order, from no more blocks than they can be spread over', async () => {
    const rows: any[] = createRows(0, 3500);
    const find = mockStoredBars(rows);

    const bars: Bars = await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, 2000);

    expect(find).toHaveBeenCalledWith(
      { exchange: Exchange.Binance, symbol: 'BTCUSDT', feed: null, timeframe: Timeframe._1Minute },
      expect.objectContaining({ sort: { firstOpenTime: -1 }, limit: 3 }),
    );

    expect(getRows(bars)).toEqual(rows.slice(-2000));
    expect([bars.exchange, bars.symbol, bars.timeframe]).toEqual([Exchange.Binance, 'BTCUSDT', Timeframe._1Minute]);
  });

  it('reads the same stored bars at any time, so a repeated backtest sees the same history', async () => {
    const rows: any[] = createRows(20_000_000, 3500);
    mockStoredBars(rows);
    const now = jest.spyOn(clock, 'now').mockReturnValue(rows[3499].openTime);
    const bars: Bars = await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, 100_000);

    now.mockReturnValue(rows[1300].openTime + 100_000 * 60_000);
    const laterBars: Bars = await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, 100_000);

    expect(getRows(bars)).toEqual(rows);
    expect(getRows(laterBars)).toEqual(rows);
  });

  it('still reads stored bars when all of them are outdated, so a download continues after the last one without a gap', async () => {
    const rows: any[] = createRows(20_000_000, 10);
    mockStoredBars(rows);
    jest.spyOn(clock, 'now').mockReturnValue(rows[9].openTime + 100_001 * 60_000);

    expect(getRows(await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, 100_000))).toEqual(rows);
  });

  it('deletes only blocks whose newest bar is outdated', async () => {
    const NOW = Date.UTC(2026, 0, 1);
    jest.spyOn(clock, 'now').mockReturnValue(NOW);
    jest.spyOn(appConfig.collection, 'findOne').mockResolvedValue(null);
    jest.spyOn(appConfig.collection, 'findOneAndUpdate').mockResolvedValue(null);
    const deleteBars = jest.spyOn(barBlock.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });

    await database.deleteOutdatedBars();

    const [{ $or: conditions }]: any[] = deleteBars.mock.calls[0];
    expect(conditions.map(({ timeframe }: any) => timeframe)).toEqual(Object.values(Timeframe));
    expect(conditions).toContainEqual({ timeframe: Timeframe._1Minute, lastOpenTime: { $lt: NOW - 100_000 * 60_000 } });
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
    jest.spyOn(oldBars, 'updateMany').mockResolvedValue({ modifiedCount: 0 });
  }

  it('migrates CMC symbols and legacy SIP feeds, and deletes only old download timestamps', async () => {
    mockOtherMigrations([]);

    await database.runMigrations();

    expect(cmcSymbols.collection.updateMany).toHaveBeenCalledWith({ tickers: { $exists: true } }, { $rename: { tickers: 'symbols' } });
    expect(barFetchTimes.collection.deleteMany).toHaveBeenCalledWith({ createdAt: { $exists: true } });
    const legacyStocks = { exchange: Exchange.Alpaca, feed: null };
    const setSip = { $set: { feed: AlpacaFeed.Sip } };
    expect(barFetchTimes.collection.updateMany).toHaveBeenCalledWith(legacyStocks, setSip, expect.anything());
    expect(oldBars.updateMany).toHaveBeenCalledWith(legacyStocks, setSip);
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

    function createDocuments({ symbol, feed }: ExchangeSymbol): any[] {
      return DOCUMENTS.map((document) => ({ ...document, symbol, feed: feed ?? null }));
    }

    function mockDocuments(documents: any[]): void {
      jest.spyOn(oldBars, 'find').mockImplementation(({ symbol, feed }: any) => {
        const matches: any[] = documents.filter((document) => document.symbol === symbol && document.feed === feed);
        return { sort: ({ openTime }: any) => createCursor(matches.sort((a, b) => openTime * (a.openTime - b.openTime))) };
      });
    }

    function createCursor(documents: any[]): object {
      const remainingDocuments: any[] = [...documents];
      return { hasNext: async () => remainingDocuments.length > 0, next: async () => remainingDocuments.shift() };
    }

    function mockCollections(): void {
      mockOtherMigrations(['bars']);
      storedBlocks = [];
      dropOldBars = jest.spyOn(oldBars, 'drop').mockResolvedValue(true) as any;
      jest.spyOn(oldBars, 'indexExists').mockResolvedValue(false);
      jest.spyOn(oldBars, 'createIndex').mockResolvedValue('index');
      jest
        .spyOn(oldBars, 'aggregate')
        .mockReturnValue({ toArray: async () => TICKERS.map((ticker) => ({ _id: { feed: null, ...ticker } })) });
      mockDocuments(TICKERS.flatMap(createDocuments).reverse());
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

      const rows: any[] = DOCUMENTS.map(({ openTime, openPrice, closePrice, highPrice, lowPrice, volume, numberOfTrades }) => ({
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

    it('stores duplicate bars only once', async () => {
      mockCollections();
      const documents: any[] = TICKERS.flatMap(createDocuments);
      mockDocuments(documents.flatMap((document) => [document, { ...document, openPrice: 0 }, { ...document, openPrice: 0 }]));

      await database.runMigrations();

      const blocks: BarBlock[] = storedBlocks.filter((block) => block.symbol === 'AAPL');
      const bars: Bars = createBarsFromBlocks(TICKERS[0], Timeframe._1Minute, blocks);
      expect([...bars.openTimes.getValues()]).toEqual(DOCUMENTS.map((document) => document.openTime));
      expect([...bars.openPrices.getValues()]).toEqual(DOCUMENTS.map((document) => document.openPrice));
      expect(dropOldBars).toHaveBeenCalledTimes(1);
    });

    it('adds the bars of a stock without a feed to its SIP bars', async () => {
      mockCollections();
      const sipTicker = { ...TICKERS[0], feed: AlpacaFeed.Sip };
      const olderDocuments: any[] = createDocuments({ ...sipTicker, feed: undefined }).slice(0, 900);
      const newerDocuments: any[] = createDocuments(sipTicker).slice(600);
      mockDocuments([...newerDocuments, ...olderDocuments, ...createDocuments(TICKERS[0]).slice(0, 1)]);
      jest.spyOn(oldBars, 'aggregate').mockReturnValue({ toArray: async () => [{ _id: sipTicker }] });

      jest.spyOn(oldBars, 'updateMany').mockImplementation(async (_filter: any, { $set }: any) => {
        olderDocuments.forEach((document) => Object.assign(document, $set));
        return { modifiedCount: olderDocuments.length };
      });

      await database.runMigrations();

      expect(storedBlocks.map((block) => block.feed)).toEqual([AlpacaFeed.Sip, AlpacaFeed.Sip]);
      const bars: Bars = createBarsFromBlocks(sipTicker, Timeframe._1Minute, storedBlocks);
      expect([...bars.openTimes.getValues()]).toEqual(DOCUMENTS.map((document) => document.openTime));
    });

    it('keeps the single bars when a property is missing in every stored block', async () => {
      mockCollections();

      jest.spyOn(barBlock.collection, 'insertMany').mockImplementation(async (blocks: any) => {
        storedBlocks.push(...blocks.map(({ tradeCounts, ...block }: any) => block));
        return { insertedIds: {} };
      });

      await expect(database.runMigrations()).rejects.toThrow('ALPACA AAPL 1m: the converted bars differ from the original bars');
      expect(dropOldBars).not.toHaveBeenCalled();
    });

    it('uses an existing index', async () => {
      mockCollections();
      jest.spyOn(oldBars, 'indexExists').mockResolvedValue(true);

      await database.runMigrations();

      expect(oldBars.createIndex).not.toHaveBeenCalled();
    });
  });
});
