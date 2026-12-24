import { BarBlock } from '@interfaces';
import { DeleteResult, UpdateResult } from 'mongodb';
import { AlpacaFeed, Bar, BarPrices, Bars, Exchange } from '@shared';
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
    await this.setMissingAlpacaFeedsOfBarFetchTimes();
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

  private async setMissingAlpacaFeedsOfBarFetchTimes(): Promise<void> {
    await this.barFetchTimes.updateMany({ exchange: Exchange.Alpaca, feed: null }, { $set: { feed: AlpacaFeed.Sip } });
  }

  private async convertBarsToBlocks(): Promise<void> {
    if (!(await this.hasCollection(this.BARS_COLLECTION_NAME))) return;
    this.log('Converting bars to blocks');
    await this.barBlock.init();
    await this.createBarIndex();

    const feed = { $cond: [{ $eq: ['$exchange', Exchange.Alpaca] }, { $ifNull: ['$feed', AlpacaFeed.Sip] }, null] };

    const tickers = await this.bars
      .aggregate([{ $group: { _id: { exchange: '$exchange', symbol: '$symbol', feed, timeframe: '$timeframe' } } }], { allowDiskUse: true })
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
    const INDEX_NAME = 'exchange_1_symbol_1_feed_1_timeframe_1_openTime_1';
    if (await this.bars.indexExists(INDEX_NAME)) return;
    await this.bars.createIndex({ exchange: 1, symbol: 1, feed: 1, timeframe: 1, openTime: 1 }, { name: INDEX_NAME });
  }

  private async convertTickerToBlocks({ exchange, symbol, feed, timeframe }: any): Promise<void> {
    const filter = { exchange, symbol, feed, timeframe };
    const bars: Bars = await this.readBars(filter);
    await this.barBlock.deleteMany(filter);
    await this.barBlock.insertMany(createBarBlocks(bars));

    const blocks: BarBlock[] = await this.barBlock.find(filter).sort({ firstOpenTime: 1 }).lean<BarBlock[]>();
    const storedBars: Bars = createBarsFromBlocks(bars, timeframe, blocks);

    if (storedBars.count !== bars.count || storedBars.getChangedIndices(bars).length) {
      throw new Error(`${exchange} ${symbol} ${timeframe}: the converted bars differ from the original bars, which were kept`);
    }
  }

  private async readBars({ exchange, symbol, feed, timeframe }: any): Promise<Bars> {
    const bars = new Bars({ exchange, symbol, feed: feed ?? undefined }, timeframe);
    const sipOrMissing = { $in: [AlpacaFeed.Sip, null] };
    const storedFeed = feed === AlpacaFeed.Sip ? sipOrMissing : feed;
    const documents = this.bars.find({ exchange, symbol, feed: storedFeed, timeframe }).sort({ openTime: 1 });

    while (await documents.hasNext()) {
      const bar: Bar = this.createBar(await documents.next());
      const isDuplicate: boolean = bars.count > 0 && bar.openTime === bars.openTimes.at(bars.index);
      if (!isDuplicate) bars.add(bar);
    }

    return bars;
  }

  private createBar({ openTime, openPrice, closePrice, highPrice, lowPrice, volume, numberOfTrades }: any): Bar {
    const prices: BarPrices = { open: openPrice, close: closePrice, high: highPrice, low: lowPrice };
    return { openTime, prices, volume, tradeCount: numberOfTrades ?? undefined, fundingRate: 0 };
  }

  private async hasCollection(collectionName: string): Promise<boolean> {
    const collections = await mongoose.connection.listCollections();
    return collections.some((collection) => collection.name === collectionName);
  }
}
