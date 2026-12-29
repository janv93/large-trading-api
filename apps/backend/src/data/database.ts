import { MS_PER_DAY } from '@constants';
import { BarBlock, BarBlockRange, DatabaseMaintenanceState, FundingPayment, TimeRange } from '@interfaces';
import { AlpacaFeed, Bars, Exchange, Timeframe } from '@shared';
import { clock, getGaps, isInTimeRange } from '@utils';
import mongoose from 'mongoose';
import Base from '../base';
import executionContext from '../execution-context';
import { createBarBlocks, createBarsFromBlocks } from './bar-blocks';
import DatabaseMigrations from './database-migrations';
import {
  alpacaSymbolsSchema,
  appConfigSchema,
  barBlockSchema,
  barFetchTimesSchema,
  binanceRateLimitSchema,
  binanceSymbolsSchema,
  cmcSymbolsSchema,
  fundingPaymentSchema,
  fundingRangeSchema,
  handledStockSplitsSchema,
} from './schemas';

mongoose.set('strictQuery', true);

mongoose.plugin((schema: mongoose.Schema) =>
  schema.pre('find', function () {
    this.setOptions({ signal: executionContext.signal });
  }),
);

class Database extends Base {
  private barBlock: mongoose.Model<any>;
  private fundingPayment: mongoose.Model<any>;
  private fundingRange: mongoose.Model<any>;
  private alpacaSymbols: mongoose.Model<any>;
  private binanceSymbols: mongoose.Model<any>;
  private binanceRateLimit: mongoose.Model<any>;
  private cmcSymbols: mongoose.Model<any>;
  private appConfig: mongoose.Model<any>;
  private barFetchTimes: mongoose.Model<any>;
  private handledStockSplits: mongoose.Model<any>;
  private readonly lastBarFetchTimes = new Map<string, number | undefined>();

  constructor() {
    super();
    this.barBlock = mongoose.model('BarBlock', barBlockSchema);
    this.fundingPayment = mongoose.model('FundingPayment', fundingPaymentSchema);
    this.fundingRange = mongoose.model('FundingRange', fundingRangeSchema);
    this.alpacaSymbols = mongoose.model('AlpacaSymbols', alpacaSymbolsSchema);
    this.binanceSymbols = mongoose.model('BinanceSymbols', binanceSymbolsSchema);
    this.binanceRateLimit = mongoose.model('BinanceRateLimit', binanceRateLimitSchema);
    this.cmcSymbols = mongoose.model('CmcSymbols', cmcSymbolsSchema);
    this.appConfig = mongoose.model('AppConfig', appConfigSchema);
    this.barFetchTimes = mongoose.model('BarFetchTimes', barFetchTimesSchema);
    this.handledStockSplits = mongoose.model('HandledStockSplits', handledStockSplitsSchema);
  }

  public async init(): Promise<void> {
    try {
      await mongoose.connect(process.env.mongo_connection_string as string);
      this.log('Mongo connected');
    } catch (err) {
      this.logErr(err);
      throw err;
    }
  }

  public async writeBars(bars: Bars, timeRange: TimeRange): Promise<void> {
    const { exchange, symbol, feed, timeframe } = bars;

    try {
      const storedRanges: BarBlockRange[] = await this.readBarBlockRanges(symbol, timeframe, exchange, feed);

      for (const gap of getGaps(storedRanges, timeRange)) {
        const barIndices: number[] = bars.getIndices().filter((i) => isInTimeRange(bars.openTimes.at(i), gap));
        const previousRange: BarBlockRange | undefined = storedRanges.find((storedRange) => storedRange.endTime === gap.startTime);
        await this.writeBarsInGap(bars.select(barIndices), gap, previousRange);
      }

      this.log(`Wrote ${bars.lengthAtIndex} bars for ${symbol}`);
    } catch (err) {
      this.logErr('Failed to write bars: ', err);
      throw err;
    }
  }

  public async readBarBlockRanges(symbol: string, timeframe: Timeframe, exchange: Exchange, feed?: AlpacaFeed): Promise<BarBlockRange[]> {
    const filter = { exchange, symbol, timeframe, ...(feed && { feed }) };

    try {
      return await this.barBlock
        .find(filter, { _id: 0, startTime: 1, endTime: 1, barCount: 1, lastOpenTime: 1 })
        .sort({ startTime: 1 })
        .lean<BarBlockRange[]>();
    } catch (err) {
      this.logErr(`Failed to read the time ranges of the ${symbol} bars`, err);
      throw err;
    }
  }

  public async readBars(symbol: string, timeframe: Timeframe, exchange: Exchange, startTime: number, feed?: AlpacaFeed): Promise<Bars> {
    try {
      const blocks: BarBlock[] = await this.barBlock
        .find({ ...this.getBarFilter(symbol, timeframe, exchange, feed), startTime: { $gte: startTime } })
        .sort({ startTime: 1 })
        .lean<BarBlock[]>();

      const bars: Bars = createBarsFromBlocks({ exchange, symbol, feed }, timeframe, blocks);

      if (bars.lengthAtIndex) {
        this.log(`Read ${bars.lengthAtIndex} bars for symbol ${symbol}`);
      } else {
        this.log('No bars found');
      }

      return bars;
    } catch (err) {
      this.logErr(`Failed to retrieve bars for symbol "${symbol}" and timeframe "${timeframe}"`, err);
      throw err;
    }
  }

  public async deleteTimeRangeSince(
    symbol: string,
    timeframe: Timeframe,
    exchange: Exchange,
    startTimeWithoutBars: number,
    feed?: AlpacaFeed,
  ): Promise<void> {
    const filter = this.getBarFilter(symbol, timeframe, exchange, feed);
    await this.barBlock.deleteMany({ ...filter, startTime: { $gte: startTimeWithoutBars } });
    await this.barBlock.updateOne({ ...filter, endTime: { $gt: startTimeWithoutBars } }, { endTime: startTimeWithoutBars });
  }

  public async readFundingPayments(exchange: Exchange, symbol: string, { startTime, endTime }: TimeRange): Promise<FundingPayment[]> {
    const filter = { exchange, symbol, time: { $gte: startTime, $lt: endTime } };
    const documents = await this.fundingPayment.find(filter).sort({ time: 1 }).lean();
    return documents.map((document) => ({ time: document.time, rate: document.rate }));
  }

  public async readFundingRanges(exchange: Exchange, symbol: string): Promise<TimeRange[]> {
    return this.fundingRange.find({ exchange, symbol }).sort({ startTime: 1 }).lean<TimeRange[]>();
  }

  public async writeFundingPayments(
    exchange: Exchange,
    symbol: string,
    fundingPayments: FundingPayment[],
    { startTime, endTime }: TimeRange,
  ): Promise<void> {
    const bulkWriteOperations = fundingPayments.map((fundingPayment: FundingPayment) => ({
      updateOne: {
        filter: { exchange, symbol, time: fundingPayment.time },
        update: { $set: { rate: fundingPayment.rate } },
        upsert: true,
      },
    }));

    if (bulkWriteOperations.length) await this.fundingPayment.bulkWrite(bulkWriteOperations, { ordered: true });

    await this.fundingRange.updateOne(
      { exchange, symbol, endTime: startTime },
      { $set: { endTime }, $setOnInsert: { startTime } },
      { upsert: true },
    );

    this.log(`Stored ${fundingPayments.length} ${symbol} funding payments`);
  }

  public async readSymbolsWithBars(exchange: Exchange): Promise<string[]> {
    try {
      this.log(`Get all ${exchange} symbols with bars`);
      return await this.barBlock.distinct('symbol', { exchange }).exec();
    } catch (err) {
      this.logErr(`Failed to retrieve ${exchange} symbols with bars`, err);
      throw err;
    }
  }

  public async deleteBarHistory(symbol: string, exchange: Exchange): Promise<void> {
    try {
      await this.barFetchTimes.deleteMany({ symbol, exchange }).exec();
      this.lastBarFetchTimes.clear();
      await this.barBlock.deleteMany({ symbol, exchange }).exec();
      this.log(`Deleted the bar history of ${symbol}`);
    } catch (err) {
      this.logErr(`Failed to delete the bar history of ${symbol}`, err);
      throw err;
    }
  }

  public async readAlpacaSymbolsIfUpToDate(): Promise<string[] | null> {
    return this.readSymbolListIfUpToDate(this.alpacaSymbols);
  }

  public async updateAlpacaSymbols(symbols: string[]): Promise<void> {
    await this.updateSymbolList(this.alpacaSymbols, symbols);
  }

  public async readBinanceSymbolsIfUpToDate(): Promise<string[] | null> {
    return this.readSymbolListIfUpToDate(this.binanceSymbols);
  }

  public async updateBinanceSymbols(symbols: string[]): Promise<void> {
    await this.updateSymbolList(this.binanceSymbols, symbols);
  }

  public async readBinanceRateLimit(): Promise<any> {
    return this.binanceRateLimit.findOne({}).lean();
  }

  public async updateBinanceRateLimit(rateLimit: any): Promise<void> {
    const { interval, intervalNum, limit } = rateLimit;
    await this.binanceRateLimit.findOneAndUpdate({}, { interval, intervalNum, limit, updatedAt: new Date(clock.now()) }, { upsert: true });
  }

  public async readCmcSymbolsIfUpToDate(): Promise<string[] | null> {
    return this.readSymbolListIfUpToDate(this.cmcSymbols);
  }

  public async updateCmcSymbols(symbols: string[]): Promise<void> {
    await this.updateSymbolList(this.cmcSymbols, symbols);
  }

  public async readLastBarFetchTime(
    symbol: string,
    timeframe: Timeframe,
    exchange: Exchange,
    feed?: AlpacaFeed,
  ): Promise<number | undefined> {
    const filter = this.getBarFilter(symbol, timeframe, exchange, feed);
    const cacheKey: string = JSON.stringify(filter);

    try {
      if (!this.lastBarFetchTimes.has(cacheKey)) {
        const document = await this.barFetchTimes.findOne(filter);
        this.lastBarFetchTimes.set(cacheKey, document?.updatedAt.getTime());
      }

      return this.lastBarFetchTimes.get(cacheKey);
    } catch (err) {
      this.logErr(`Failed to get bar fetch time for ${symbol}`, err);
      throw err;
    }
  }

  public async updateLastBarFetchTime(
    symbol: string,
    timeframe: Timeframe,
    exchange: Exchange,
    fetchTime: number,
    feed?: AlpacaFeed,
  ): Promise<void> {
    try {
      const filter = this.getBarFilter(symbol, timeframe, exchange, feed);
      const update = { $set: { updatedAt: new Date(fetchTime) } };
      await this.barFetchTimes.findOneAndUpdate(filter, update, { upsert: true });
      this.lastBarFetchTimes.set(JSON.stringify(filter), fetchTime);
    } catch (err) {
      this.logErr(`Failed to update bar fetch time for ${symbol}`, err);
      throw err;
    }
  }

  public async readHandledStockSplitIds(symbol: string): Promise<string[]> {
    try {
      const documents = await this.handledStockSplits.find({ symbol });
      return documents.map((document) => document.splitId);
    } catch (err) {
      this.logErr(`Failed to read handled stock splits of ${symbol}`, err);
      throw err;
    }
  }

  public async writeHandledStockSplitIds(symbol: string, splitIds: string[]): Promise<void> {
    const bulkWriteOperations = splitIds.map((splitId: string) => ({
      updateOne: {
        filter: { splitId },
        update: { $setOnInsert: { symbol } },
        upsert: true,
      },
    }));

    try {
      await this.handledStockSplits.bulkWrite(bulkWriteOperations, { ordered: false });
      this.log(`Stored ${splitIds.length} handled ${symbol} stock splits`);
    } catch (err) {
      this.logErr(`Failed to store handled stock splits of ${symbol}`, err);
      throw err;
    }
  }

  public async readHadStockSplitCleanup(): Promise<boolean> {
    const appConfig: DatabaseMaintenanceState | null = await this.readAppConfig();
    return appConfig?.hadStockSplitCleanup ?? false;
  }

  public async updateHadStockSplitCleanup(): Promise<void> {
    try {
      await this.appConfig.findOneAndUpdate({}, { hadStockSplitCleanup: true }, { upsert: true });
      this.log(`Set stock split cleanup flag`);
    } catch (err) {
      this.logErr(`Failed setting stock split cleanup flag`, err);
      throw err;
    }
  }

  public runMigrations(): Promise<void> {
    const migrations = new DatabaseMigrations(this.barBlock, this.fundingPayment, this.fundingRange, this.cmcSymbols, this.barFetchTimes);
    return migrations.run();
  }

  private async writeBarsInGap(bars: Bars, gap: TimeRange, previousRange?: BarBlockRange): Promise<void> {
    const { exchange, symbol, feed, timeframe } = bars;
    const filter = this.getBarFilter(symbol, timeframe, exchange, feed);
    const startTime: number = previousRange?.startTime ?? gap.startTime;
    const previousBlocks: BarBlock[] = previousRange ? await this.barBlock.find({ ...filter, startTime }).lean<BarBlock[]>() : [];
    const barsToWrite: Bars = createBarsFromBlocks(bars, timeframe, previousBlocks);
    barsToWrite.append(bars);

    const bulkWriteOperations = createBarBlocks(barsToWrite, { startTime, endTime: gap.endTime }).map((block: BarBlock) => ({
      replaceOne: {
        filter: { ...filter, startTime: block.startTime },
        replacement: block,
        upsert: true,
      },
    }));

    await this.barBlock.bulkWrite(bulkWriteOperations, { ordered: true });
  }

  private getBarFilter(symbol: string, timeframe: Timeframe, exchange: Exchange, feed?: AlpacaFeed) {
    return { exchange, symbol, feed: feed ?? null, timeframe };
  }

  private async readSymbolListIfUpToDate(model: mongoose.Model<any>): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);

    try {
      const document = await model.findOne({});

      if (document && document.updatedAt < oneDayAgo) {
        this.log(`${model.modelName} outdated`);
        return null;
      }

      this.log(`Read ${model.modelName}`);
      return document ? document.symbols : null;
    } catch (err) {
      this.logErr(`Failed to retrieve ${model.modelName}`, err);
      throw err;
    }
  }

  private async updateSymbolList(model: mongoose.Model<any>, symbols: string[]): Promise<void> {
    try {
      await model.findOneAndUpdate({}, { symbols, updatedAt: new Date(clock.now()) }, { upsert: true });
      this.log(`Updated ${model.modelName}`);
    } catch (err) {
      this.logErr(`Failed to update ${model.modelName}: `, err);
      throw err;
    }
  }

  private async readAppConfig(): Promise<DatabaseMaintenanceState | null> {
    try {
      const appConfig: DatabaseMaintenanceState | null = await this.appConfig.findOne();
      this.log(`Read app config`);
      return appConfig;
    } catch (err) {
      this.logErr(`Failed to retrieve app config`, err);
      throw err;
    }
  }
}

export default new Database();
