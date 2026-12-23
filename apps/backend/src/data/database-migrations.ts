import { DeleteResult, UpdateResult } from 'mongodb';
import { AlpacaFeed, Exchange } from '@shared';
import mongoose from 'mongoose';
import Base from '../base';

export default class DatabaseMigrations extends Base {
  constructor(
    private readonly bar: mongoose.Model<any>,
    private readonly cmcSymbols: mongoose.Model<any>,
    private readonly barFetchTimes: mongoose.Model<any>,
  ) {
    super();
  }

  public async run(): Promise<void> {
    await this.createBarIndexes();
    await this.renameCmcTickersCollectionToCmcSymbols();
    await this.updateCmcTickersFieldToSymbols();
    await this.deleteBarFetchTimesTakenAtDownloadEnd();
    await this.setMissingAlpacaFeeds();
  }

  private async createBarIndexes(): Promise<void> {
    try {
      await this.bar.createIndexes();
    } catch (err: any) {
      const isDuplicateKeyError: boolean = err.code === 11000;
      if (!isDuplicateKeyError) throw err;
      await this.deleteDuplicateBars();
      await this.bar.createIndexes();
    }
  }

  private async deleteDuplicateBars(): Promise<void> {
    this.log('Deleting duplicate bars');

    const duplicateGroups = await this.bar
      .aggregate([
        {
          $group: {
            _id: { exchange: '$exchange', symbol: '$symbol', feed: '$feed', timeframe: '$timeframe', openTime: '$openTime' },
            ids: { $push: '$_id' },
          },
        },
        { $match: { 'ids.1': { $exists: true } } },
      ])
      .allowDiskUse(true);

    const deleteOperations = duplicateGroups.map((group) => ({ deleteMany: { filter: { _id: { $in: group.ids.slice(1) } } } }));
    await this.bar.bulkWrite(deleteOperations);
    this.log(`Deleted duplicates of ${duplicateGroups.length} bars`);
  }

  private async renameCmcTickersCollectionToCmcSymbols(): Promise<void> {
    const TICKERS_COLLECTION_NAME = 'cmctickers';
    await this.cmcSymbols.init();
    const collectionNames: string[] = (await mongoose.connection.listCollections()).map((collection) => collection.name);
    if (!collectionNames.includes(TICKERS_COLLECTION_NAME)) return;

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
    const symbolsWithoutFeed: string[] = await this.bar.distinct('symbol', filter);
    this.startProgress(symbolsWithoutFeed.length);

    await Promise.all(
      symbolsWithoutFeed.map(async (symbol: string) => {
        await this.bar.updateMany({ ...filter, symbol }, update);
        this.addProgress(1);
      }),
    );

    this.endProgress();
    await this.barFetchTimes.updateMany(filter, update);
  }
}
