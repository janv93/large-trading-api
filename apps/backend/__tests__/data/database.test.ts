import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { BarBlock, TimeRange } from '@interfaces';
import mongoose from 'mongoose';
import { createBarBlocks, createBarsFromBlocks } from '../../src/data/bar-blocks';
import database from '../../src/data/database';
import { createBarRow, createBars, getRows } from '../bar-helpers';

const { barBlock, barFetchTimes, cmcSymbols, fundingPayment, fundingRange } = database as any;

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
  const MS_PER_BAR = 60_000;
  const BTCUSDT: ExchangeSymbol = { exchange: Exchange.Binance, symbol: 'BTCUSDT' };
  let storedBlocks: BarBlock[];
  let bulkWrite: any;

  beforeEach(() => {
    storedBlocks = [];

    jest.spyOn(barBlock.collection, 'find').mockImplementation(((filter: any) => ({
      toArray: async () =>
        storedBlocks.filter(({ startTime }) => isRequestedStartTime(startTime, filter.startTime)).sort((a, b) => a.startTime - b.startTime),
    })) as any);

    bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockImplementation(async (operations: any) => {
      for (const { replaceOne } of operations) {
        storedBlocks = storedBlocks.filter((block) => block.startTime !== replaceOne.filter.startTime);
        storedBlocks.push(replaceOne.replacement);
      }

      return { modifiedCount: operations.length };
    });
  });

  function isRequestedStartTime(startTime: number, condition: any): boolean {
    if (condition === undefined) return true;
    return condition.$gte === undefined ? startTime === condition : startTime >= condition.$gte;
  }

  async function writeRows(rows: any[], firstIndex: number, endIndex: number): Promise<void> {
    const timeRange: TimeRange = { startTime: firstIndex * MS_PER_BAR, endTime: endIndex * MS_PER_BAR };
    await database.writeBars(createBars(rows), timeRange);
  }

  async function readRows(): Promise<any[]> {
    return getRows(await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, -Infinity));
  }

  function getStoredRanges(): number[][] {
    const sortedBlocks: BarBlock[] = [...storedBlocks].sort((a, b) => a.startTime - b.startTime);
    return sortedBlocks.map(({ startTime, endTime, barCount }) => [startTime / MS_PER_BAR, endTime / MS_PER_BAR, barCount]);
  }

  it.each([
    { name: 'SIP', feed: AlpacaFeed.Sip },
    { name: 'IEX', feed: AlpacaFeed.Iex },
  ])('writes $name bars in order and replaces only blocks of the same feed', async ({ feed }) => {
    const rows: any[] = createRows(0, 1500);
    const timeRange: TimeRange = { startTime: 0, endTime: 1500 * MS_PER_BAR };
    await database.writeBars(createBars(rows, { exchange: Exchange.Alpaca, symbol: 'AAPL', feed }), timeRange);

    const [operations, options]: any[] = bulkWrite.mock.calls[0];
    expect(options.ordered).toBe(true);
    expect(operations.map(({ replaceOne }: any) => replaceOne.upsert)).toEqual([true, true]);

    expect(operations.map(({ replaceOne }: any) => replaceOne.filter)).toEqual([
      { exchange: Exchange.Alpaca, symbol: 'AAPL', feed, timeframe: Timeframe._1Minute, startTime: 0 },
      { exchange: Exchange.Alpaca, symbol: 'AAPL', feed, timeframe: Timeframe._1Minute, startTime: 60_000_000 },
    ]);

    expect(storedBlocks.map((block) => block.feed)).toEqual([feed, feed]);
    expect(getRows(createBarsFromBlocks({ exchange: Exchange.Alpaca, symbol: 'AAPL', feed }, Timeframe._1Minute, storedBlocks))).toEqual(
      rows,
    );
  });

  it('fills the last block before it starts another one', async () => {
    const rows: any[] = createRows(0, 1500);
    await writeRows(rows.slice(0, 998), 0, 998);
    await writeRows(rows.slice(998), 998, 1500);

    expect(getStoredRanges()).toEqual([
      [0, 1000, 1000],
      [1000, 1500, 500],
    ]);

    expect(await readRows()).toEqual(rows);
  });

  it('closes a gap in which the exchange has no bars, for example a weekend', async () => {
    const rows: any[] = [...createRows(0, 10), ...createRows(100, 10)];
    await writeRows(rows.slice(0, 10), 0, 10);
    await writeRows(rows.slice(10), 100, 110);
    await writeRows([], 10, 100);

    expect(getStoredRanges()).toEqual([
      [0, 100, 10],
      [100, 110, 10],
    ]);

    expect(await readRows()).toEqual(rows);
  });

  it('remembers a time range without bars that no stored block continues into', async () => {
    await writeRows([], 0, 50);

    expect(getStoredRanges()).toEqual([[0, 50, 0]]);
    expect(await readRows()).toEqual([]);
  });

  it('keeps every bar only once when another download of the same symbol already stored some of the new bars', async () => {
    const rows: any[] = createRows(0, 5);
    const storedRows: any[] = rows.slice(1, 4);
    const downloadedRows: any[] = rows.map((row) => ({ ...row, volume: 1 }));
    await writeRows(storedRows, 1, 4);
    await writeRows(downloadedRows, 0, 5);

    expect(await readRows()).toEqual([downloadedRows[0], ...storedRows, downloadedRows[4]]);
  });

  it('stores the same bars whatever the order in which overlapping time ranges are written', async () => {
    const rows: any[] = createRows(0, 6000).filter((_, i) => i % 7 !== 0 && (i < 2000 || i > 2900));
    const EDGES: number[] = [4100, 4900, 500, 700, 5200, 6000, 650, 2100, 2200, 2800, 0, 550, 2700, 4200, 1000, 5500, 4800, 5300, 0, 6000];

    for (let i = 0; i < EDGES.length; i += 2) {
      const rangeRows: any[] = rows.filter(({ openTime }) => openTime >= EDGES[i] * MS_PER_BAR && openTime < EDGES[i + 1] * MS_PER_BAR);
      await writeRows(rangeRows, EDGES[i], EDGES[i + 1]);
    }

    const storedRanges: number[][] = getStoredRanges();
    expect(await readRows()).toEqual(rows);
    expect(storedRanges.slice(1).map(([startTime]) => startTime)).toEqual(storedRanges.slice(0, -1).map(([, endTime]) => endTime));
    expect(Math.max(...storedRanges.map(([, , barCount]) => barCount))).toBeLessThanOrEqual(1000);
  });

  it('writes nothing when the whole time range is already stored', async () => {
    await writeRows(createRows(0, 10), 0, 10);
    bulkWrite.mockClear();
    await writeRows(createRows(2, 5), 2, 7);

    expect(bulkWrite).not.toHaveBeenCalled();
  });

  it('deletes the time range since the last bar, but no bars', async () => {
    const filter = { exchange: Exchange.Binance, symbol: 'BTCUSDT', feed: null, timeframe: Timeframe._1Minute };
    const deleteBlocks = jest.spyOn(barBlock.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });
    const updateBlock = jest.spyOn(barBlock.collection, 'updateOne').mockResolvedValue({ modifiedCount: 1 });

    const startTimeWithoutBars: number = 9 * MS_PER_BAR + 1;
    await database.deleteTimeRangeSince('BTCUSDT', Timeframe._1Minute, Exchange.Binance, startTimeWithoutBars);

    expect(deleteBlocks).toHaveBeenCalledWith({ ...filter, startTime: { $gte: startTimeWithoutBars } }, expect.anything());
    expect(updateBlock).toHaveBeenCalledWith(
      { ...filter, endTime: { $gt: startTimeWithoutBars } },
      { $set: { endTime: startTimeWithoutBars } },
      expect.anything(),
    );
  });

  it('reads the bars from a start time on, however old they are', async () => {
    const rows: any[] = createRows(0, 3500);
    await writeRows(rows, 0, 3500);
    const bars: Bars = await database.readBars('BTCUSDT', Timeframe._1Minute, Exchange.Binance, 1000 * MS_PER_BAR);

    expect(getRows(bars)).toEqual(rows.slice(1000));
    expect([bars.exchange, bars.symbol, bars.timeframe]).toEqual([BTCUSDT.exchange, BTCUSDT.symbol, Timeframe._1Minute]);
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

describe('last download times', () => {
  const FETCH_TIME: number = Date.UTC(2026, 11, 18, 12);
  let findOne: any;

  function readLastBarFetchTime(feed: AlpacaFeed): Promise<number | undefined> {
    return database.readLastBarFetchTime('AAPL', Timeframe._1Minute, Exchange.Alpaca, feed);
  }

  beforeEach(async () => {
    jest.spyOn(barFetchTimes.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });
    jest.spyOn(barBlock.collection, 'deleteMany').mockResolvedValue({ deletedCount: 1 });
    jest.spyOn(barFetchTimes.collection, 'findOneAndUpdate').mockResolvedValue(null);
    findOne = jest.spyOn(barFetchTimes.collection, 'findOne').mockResolvedValue(null);
    await database.deleteBarHistory('AAPL', Exchange.Alpaca);
  });

  it.each([FETCH_TIME, undefined])('reads a download time (%s) from the database only once', async (fetchTime) => {
    findOne.mockResolvedValue(fetchTime === undefined ? null : { updatedAt: new Date(fetchTime) });

    expect([await readLastBarFetchTime(AlpacaFeed.Sip), await readLastBarFetchTime(AlpacaFeed.Sip)]).toEqual([fetchTime, fetchTime]);
    expect(findOne).toHaveBeenCalledTimes(1);
  });

  it('returns a new download time only for the feed that was downloaded', async () => {
    await readLastBarFetchTime(AlpacaFeed.Sip);
    await database.updateLastBarFetchTime('AAPL', Timeframe._1Minute, Exchange.Alpaca, FETCH_TIME, AlpacaFeed.Sip);

    expect([await readLastBarFetchTime(AlpacaFeed.Sip), await readLastBarFetchTime(AlpacaFeed.Iex)]).toEqual([FETCH_TIME, undefined]);
  });

  it('keeps the old download time when a new one could not be stored', async () => {
    await readLastBarFetchTime(AlpacaFeed.Sip);
    jest.spyOn(barFetchTimes.collection, 'findOneAndUpdate').mockRejectedValue(new Error('write failed'));
    const update: Promise<void> = database.updateLastBarFetchTime('AAPL', Timeframe._1Minute, Exchange.Alpaca, FETCH_TIME, AlpacaFeed.Sip);

    await expect(update).rejects.toThrow('write failed');
    expect(await readLastBarFetchTime(AlpacaFeed.Sip)).toBeUndefined();
  });

  it('forgets the download times of every feed when the bars of a symbol are deleted', async () => {
    await database.updateLastBarFetchTime('AAPL', Timeframe._1Minute, Exchange.Alpaca, FETCH_TIME, AlpacaFeed.Sip);
    await database.updateLastBarFetchTime('AAPL', Timeframe._1Minute, Exchange.Alpaca, FETCH_TIME, AlpacaFeed.Iex);
    await database.deleteBarHistory('AAPL', Exchange.Alpaca);

    expect([await readLastBarFetchTime(AlpacaFeed.Sip), await readLastBarFetchTime(AlpacaFeed.Iex)]).toEqual([undefined, undefined]);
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
    jest.spyOn(barBlock, 'syncIndexes').mockResolvedValue([]);
    jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(null);
    jest.spyOn(barBlock.collection, 'aggregate').mockReturnValue({ toArray: async () => [] });
    jest.spyOn(fundingPayment, 'aggregate').mockResolvedValue([]);
    jest.spyOn(fundingRange, 'deleteMany').mockResolvedValue({ deletedCount: 0 });
    jest.spyOn(fundingRange, 'insertMany').mockResolvedValue([]);
  }

  function mockSingleBars(tickers: any[]): void {
    jest.spyOn(oldBars, 'aggregate').mockReturnValue({ toArray: async () => tickers });
    jest.spyOn(oldBars, 'indexExists').mockResolvedValue(true);
    jest.spyOn(oldBars, 'drop').mockResolvedValue(true);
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

  it.each([
    { name: 'blocks without time ranges', collectionNames: ['barblocks'], oldBlock: { firstOpenTime: 0 } },
    { name: 'single bars', collectionNames: ['bars'], oldBlock: null },
  ])('remembers that the funding payments of a database with $name were downloaded up to the newest one', async (oldDatabase) => {
    mockOtherMigrations(oldDatabase.collectionNames);
    mockSingleBars([]);
    jest.spyOn(barBlock.collection, 'indexExists').mockResolvedValue(false);
    jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue(oldDatabase.oldBlock);
    jest.spyOn(fundingPayment, 'aggregate').mockResolvedValue([{ _id: { exchange: Exchange.Binance, symbol: 'BTCUSDT' }, time: 1000 }]);

    await database.runMigrations();

    const range = { exchange: Exchange.Binance, symbol: 'BTCUSDT', startTime: 0, endTime: 1001 };
    expect(fundingRange.insertMany).toHaveBeenCalledWith([range]);
  });

  it.each([
    { name: 'a complete database', collectionNames: ['barblocks'], hasIndex: true },
    { name: 'a database without indexes', collectionNames: ['barblocks'], hasIndex: false },
    { name: 'a database whose bars were deleted', collectionNames: [], hasIndex: false },
  ])('never changes the time ranges of $name', async ({ collectionNames, hasIndex }) => {
    mockOtherMigrations(collectionNames);
    jest.spyOn(barBlock.collection, 'indexExists').mockResolvedValue(hasIndex);
    jest.spyOn(fundingPayment, 'aggregate').mockResolvedValue([{ _id: { exchange: Exchange.Binance, symbol: 'BTCUSDT' }, time: 1000 }]);
    const block = { _id: 1, exchange: Exchange.Binance, symbol: 'BTCUSDT', timeframe: Timeframe._1Minute, startTime: 0, lastOpenTime: 1 };
    jest.spyOn(barBlock.collection, 'aggregate').mockReturnValue({ toArray: async () => [block] });
    jest.spyOn(barBlock.collection, 'dropIndexes').mockResolvedValue(true);
    const bulkWrite = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({});

    await database.runMigrations();

    expect(bulkWrite).not.toHaveBeenCalled();
    expect(fundingRange.deleteMany).not.toHaveBeenCalled();
    expect(fundingRange.insertMany).not.toHaveBeenCalled();
  });

  it('gives every stored block the time until the next block of the same ticker', async () => {
    mockOtherMigrations(['barblocks']);
    jest.spyOn(barBlock.collection, 'indexExists').mockResolvedValue(false);
    jest.spyOn(barBlock.collection, 'findOne').mockResolvedValue({ firstOpenTime: 0 });
    const btc = { exchange: Exchange.Binance, symbol: 'BTCUSDT', timeframe: Timeframe._1Minute, barCount: 2 };
    const blocks = [
      { ...btc, _id: 1, startTime: 0, lastOpenTime: 60_000 },
      { ...btc, _id: 2, startTime: 300_000, lastOpenTime: 360_000 },
      { ...btc, _id: 3, symbol: 'ETHUSDT', startTime: 600_000, lastOpenTime: 660_000 },
    ];
    jest.spyOn(barBlock.collection, 'aggregate').mockReturnValue({ toArray: async () => blocks });
    const dropIndexes = jest.spyOn(barBlock.collection, 'dropIndexes').mockResolvedValue(true);
    const bulkWrite: any = jest.spyOn(barBlock.collection, 'bulkWrite').mockResolvedValue({});

    await database.runMigrations();

    const updates: any[] = bulkWrite.mock.calls[0][0].map(({ updateOne }: any) => [updateOne.filter._id, updateOne.update.$set]);
    expect(updates).toEqual([
      [1, { startTime: 0, endTime: 300_000, barCount: 2 }],
      [2, { startTime: 300_000, endTime: 360_001, barCount: 2 }],
      [3, { startTime: 600_000, endTime: 660_001, barCount: 2 }],
    ]);
    expect(dropIndexes.mock.invocationCallOrder[0]).toBeLessThan(bulkWrite.mock.invocationCallOrder[0]);
    expect(fundingRange.insertMany.mock.invocationCallOrder[0]).toBeLessThan(dropIndexes.mock.invocationCallOrder[0]);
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
      const [unfinishedBlock]: BarBlock[] = createBarBlocks(createBars(createRows(0, 10), TICKERS[0]), { startTime: 0, endTime: 1 });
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
        expect(blocks.map((block) => [block.feed, block.startTime])).toEqual([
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
