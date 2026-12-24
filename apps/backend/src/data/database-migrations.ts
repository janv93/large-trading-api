import { BarBlock } from '@interfaces';
import { DeleteResult, UpdateResult } from 'mongodb';
import { AlpacaFeed, Bars, Exchange } from '@shared';
import mongoose from 'mongoose';
import Base from '../base';
import { createBarBlocks, createBarsFromBlocks } from './bar-blocks';

export default class DatabaseMigrations extends Base {
  private readonly BARS_COLLECTION_NAME = 'bars';
  private readonly bars = mongoose.connection.collection(this.BARS_COLLECTION_NAME);

  constructor(
    private readonly barBlock: mongoose.Model<any>,
    private readonly cmcSymbols: mongoose.Model<any>,
    private readonly barFetchTimes: mongoose.Model<any>,
  ) {
    super();
  }

  public async run(): Promise<void> {
    await this.renameCmcTickersCollectionToCmcSymbols();
    await this.updateCmcTickersFieldToSymbols();
    await this.deleteBarFetchTimesTakenAtDownloadEnd();
    await this.setMissingAlpacaFeeds();
    await this.convertBarsToBlocks();
  }

  private async renameCmcTickersCollectionToCmcSymbols(): Promise<void> {
    const TICKERS_COLLECTION_NAME = 'cmctickers';
    await this.cmcSymbols.init();
    if (!(await this.hasCollection(TICKERS_COLLECTION_NAME))) return;

    await mongoose.connection.collection(TICKERS_COLLECTION_NAME).rename(this.cmcSymbols.collection.collectionName, { dropTarget: true });
    this.log('Renamed CMC tickers collection to CMC symbols');
  }

  private async updateCmcTickersFieldToSymbols(): Promise<void> {
    const result: UpdateResult = await this.cmcSymbols.collection.updateMany(
      { tickers: { $exists: true } },
      { $rename: { tickers: 'symbols' } },
    );

    if (result.modifiedCount > 0) this.log('Renamed CMC tickers field to symbols');
  }

  private async deleteBarFetchTimesTakenAtDownloadEnd(): Promise<void> {
    const writtenByMongooseTimestamps = { createdAt: { $exists: true } };
    const result: DeleteResult = await this.barFetchTimes.collection.deleteMany(writtenByMongooseTimestamps);
    if (result.deletedCount > 0) this.log(`Deleted ${result.deletedCount} bar fetch times taken at the end of their download`);
  }

  private async setMissingAlpacaFeeds(): Promise<void> {
    const filter = { exchange: Exchange.Alpaca, feed: null };
    const update = { $set: { feed: AlpacaFeed.Sip } };
    const symbolsWithoutFeed: string[] = await this.bars.distinct('symbol', filter);
    this.startProgress(symbolsWithoutFeed.length);

    await Promise.all(
      symbolsWithoutFeed.map(async (symbol: string) => {
        await this.bars.updateMany({ ...filter, symbol }, update);
        this.addProgress(1);
      }),
    );

    this.endProgress();
    await this.barFetchTimes.updateMany(filter, update);
  }

  private async convertBarsToBlocks(): Promise<void> {
    if (!(await this.hasCollection(this.BARS_COLLECTION_NAME))) return;
    this.log('Converting bars to blocks');
    await this.barBlock.init();
    await this.createBarIndex();

    const tickers = await this.bars
      .aggregate([{ $group: { _id: { exchange: '$exchange', symbol: '$symbol', feed: '$feed', timeframe: '$timeframe' } } }], {
        allowDiskUse: true,
      })
      .toArray();

    this.startProgress(tickers.length);

    for (const ticker of tickers) {
      await this.convertTickerToBlocks(ticker._id);
      this.addProgress(1);
    }

    this.endProgress();
    await this.bars.drop();
    this.log(`Converted the bars of ${tickers.length} tickers to blocks`);
  }

  private async createBarIndex(): Promise<void> {
    const INDEX = { exchange: 1, symbol: 1, feed: 1, timeframe: 1, openTime: 1 };

    try {
      await this.bars.createIndex(INDEX, { unique: true });
    } catch (err: any) {
      const isDuplicateKeyError: boolean = err.code === 11000;
      if (!isDuplicateKeyError) throw err;
      await this.deleteDuplicateBars();
      await this.bars.createIndex(INDEX, { unique: true });
    }
  }

  private async deleteDuplicateBars(): Promise<void> {
    this.log('Deleting duplicate bars');

    const duplicateGroups = await this.bars
      .aggregate(
        [
          {
            $group: {
              _id: { exchange: '$exchange', symbol: '$symbol', feed: '$feed', timeframe: '$timeframe', openTime: '$openTime' },
              ids: { $push: '$_id' },
            },
          },
          { $match: { 'ids.1': { $exists: true } } },
        ],
        { allowDiskUse: true },
      )
      .toArray();

    const deleteOperations = duplicateGroups.map((group) => ({ deleteMany: { filter: { _id: { $in: group.ids.slice(1) } } } }));
    await this.bars.bulkWrite(deleteOperations);
    this.log(`Deleted duplicates of ${duplicateGroups.length} bars`);
  }

  private async convertTickerToBlocks({ exchange, symbol, feed, timeframe }: any): Promise<void> {
    const filter = { exchange, symbol, feed: feed ?? null, timeframe };
    const bars = new Bars({ exchange, symbol, feed }, timeframe);
    const barDocuments = await this.bars.find(filter).sort({ openTime: 1 }).toArray();

    barDocuments.forEach(({ openTime, openPrice, closePrice, highPrice, lowPrice, volume, numberOfTrades }) => {
      const prices = { open: openPrice, close: closePrice, high: highPrice, low: lowPrice };
      bars.add({ openTime, prices, volume, tradeCount: numberOfTrades ?? undefined, fundingRate: 0 });
    });

    await this.barBlock.deleteMany(filter);
    await this.barBlock.insertMany(createBarBlocks(bars));

    const blocks: BarBlock[] = await this.barBlock.find(filter).sort({ firstOpenTime: 1 }).lean<BarBlock[]>();
    const storedBars: Bars = createBarsFromBlocks(bars, timeframe, blocks);

    if (storedBars.count !== bars.count || storedBars.getChangedIndices(bars).length) {
      throw new Error(`${exchange} ${symbol} ${timeframe}: the converted bars differ from the original bars, which were kept`);
    }
  }

  private async hasCollection(collectionName: string): Promise<boolean> {
    const collections = await mongoose.connection.listCollections();
    return collections.some((collection) => collection.name === collectionName);
  }
}
