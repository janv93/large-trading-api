import { BarBlock, TimeRange } from '@interfaces';
import { DeleteResult, UpdateResult } from 'mongodb';
import { AlpacaFeed, BarPrices, Bars, Exchange } from '@shared';
import mongoose from 'mongoose';
import Base from '../base';
import { createBarBlocks, createBarsFromBlocks } from './bar-blocks';

export default class DatabaseMigrations extends Base {
  private readonly BARS_COLLECTION_NAME = 'bars';
  private readonly bars = mongoose.connection.collection(this.BARS_COLLECTION_NAME);

  constructor(
    private readonly barBlock: mongoose.Model<any>,
    private readonly fundingPayment: mongoose.Model<any>,
    private readonly fundingRange: mongoose.Model<any>,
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

    if (await this.hasBarsWithoutTimeRanges()) {
      await this.addTimeRangesOfFundingPayments();
      await this.addTimeRangesToBarBlocks();
    }

    await this.barBlock.syncIndexes();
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
    const result: UpdateResult = await this.bars.updateMany(filter, update);
    if (result.modifiedCount > 0) this.log(`Set the feed of ${result.modifiedCount} Alpaca bars`);
    await this.barFetchTimes.updateMany(filter, update);
  }

  private async hasBarsWithoutTimeRanges(): Promise<boolean> {
    if (await this.hasCollection(this.BARS_COLLECTION_NAME)) return true;
    const blocks = this.barBlock.collection;
    const INDEX_NAME = 'exchange_1_symbol_1_feed_1_timeframe_1_startTime_1';
    const hasTimeRangeIndex: boolean = (await this.hasCollection(blocks.collectionName)) && (await blocks.indexExists(INDEX_NAME));
    return !hasTimeRangeIndex && (await blocks.findOne({ firstOpenTime: { $exists: true } })) !== null;
  }

  private async addTimeRangesToBarBlocks(): Promise<void> {
    const collection = this.barBlock.collection;
    const startTime = { $ifNull: ['$startTime', '$firstOpenTime'] };
    const barCount = { $divide: [{ $binarySize: '$openTimes' }, Float64Array.BYTES_PER_ELEMENT] };

    const blocks: any[] = await collection
      .aggregate(
        [
          { $project: { exchange: 1, symbol: 1, feed: 1, timeframe: 1, startTime, barCount, lastOpenTime: 1 } },
          { $sort: { exchange: 1, symbol: 1, feed: 1, timeframe: 1, startTime: 1 } },
        ],
        { allowDiskUse: true },
      )
      .toArray();

    if (!blocks.length) return;
    this.log('Adding time ranges to the stored bars');

    const bulkWriteOperations = blocks.map((block, i) => {
      const nextBlock: any = blocks[i + 1];
      const hasNextBlock: boolean = nextBlock !== undefined && this.isSameTicker(block, nextBlock);
      const endTime: number = hasNextBlock ? nextBlock.startTime : block.lastOpenTime + 1;
      const update = { $set: { startTime: block.startTime, endTime, barCount: block.barCount }, $unset: { firstOpenTime: '' } };
      return { updateOne: { filter: { _id: block._id }, update } };
    });

    await collection.dropIndexes();
    await collection.bulkWrite(bulkWriteOperations, { ordered: false });
  }

  private isSameTicker(a: any, b: any): boolean {
    return a.exchange === b.exchange && a.symbol === b.symbol && a.feed === b.feed && a.timeframe === b.timeframe;
  }

  private async addTimeRangesOfFundingPayments(): Promise<void> {
    const newestPayments = await this.fundingPayment.aggregate([
      { $group: { _id: { exchange: '$exchange', symbol: '$symbol' }, time: { $max: '$time' } } },
    ]);

    await this.fundingRange.deleteMany({});
    await this.fundingRange.insertMany(newestPayments.map(({ _id, time }) => ({ ..._id, startTime: 0, endTime: time + 1 })));
  }

  private async convertBarsToBlocks(): Promise<void> {
    if (!(await this.hasCollection(this.BARS_COLLECTION_NAME))) return;
    this.log('Converting bars to blocks');
    await this.createBarIndex();

    const ticker = { exchange: '$exchange', symbol: '$symbol', feed: { $ifNull: ['$feed', null] }, timeframe: '$timeframe' };
    const tickers = await this.bars.aggregate([{ $group: { _id: ticker } }], { allowDiskUse: true }).toArray();

    this.startProgress(tickers.length);

    for (const { _id } of tickers) {
      await this.convertTickerToBlocks(_id);
      this.addProgress(1);
    }

    this.endProgress();
    await this.bars.drop();
    this.log(`Converted the bars of ${tickers.length} tickers to blocks`);
  }

  private async createBarIndex(): Promise<void> {
    const INDEX_NAME = 'exchange_1_symbol_1_feed_1_timeframe_1_openTime_1';
    if (await this.bars.indexExists(INDEX_NAME)) return;
    await this.bars.createIndex({ exchange: 1, symbol: 1, feed: 1, timeframe: 1, openTime: 1 }, { name: INDEX_NAME });
  }

  private async convertTickerToBlocks({ exchange, symbol, feed, timeframe }: any): Promise<void> {
    const filter = { exchange, symbol, feed, timeframe };
    const bars: Bars = await this.readBars(filter);
    await this.barBlock.deleteMany(filter);
    const timeRange: TimeRange = { startTime: bars.openTimes.at(0), endTime: bars.openTimes.at(bars.index) + 1 };
    await this.barBlock.insertMany(createBarBlocks(bars, timeRange));

    const blocks: BarBlock[] = await this.barBlock.find(filter).sort({ startTime: 1 }).lean<BarBlock[]>();
    const storedBars: Bars = createBarsFromBlocks(bars, timeframe, blocks);

    if (storedBars.lengthAtIndex !== bars.lengthAtIndex || storedBars.getChangedIndices(bars).length) {
      throw new Error(`${exchange} ${symbol} ${timeframe}: the converted bars differ from the original bars, which were kept`);
    }
  }

  private async readBars({ exchange, symbol, feed, timeframe }: any): Promise<Bars> {
    const bars = new Bars({ exchange, symbol, feed: feed ?? undefined }, timeframe);
    const documents = this.bars.find({ exchange, symbol, feed, timeframe }).sort({ openTime: 1 });

    while (await documents.hasNext()) {
      const { openTime, openPrice, closePrice, highPrice, lowPrice, volume, numberOfTrades }: any = await documents.next();
      const isDuplicate: boolean = bars.lengthAtIndex > 0 && openTime === bars.openTimes.at(bars.index);
      const prices: BarPrices = { open: openPrice, close: closePrice, high: highPrice, low: lowPrice };
      if (!isDuplicate) bars.add(openTime, prices, volume, numberOfTrades ?? undefined);
    }

    return bars;
  }

  private async hasCollection(collectionName: string): Promise<boolean> {
    const collections = await mongoose.connection.listCollections();
    return collections.some((collection) => collection.name === collectionName);
  }
}
