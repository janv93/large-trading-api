import { MS_PER_DAY } from '@constants';
import { DatabaseMaintenanceState, FundingPayment } from '@interfaces';
import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import { calcStartTime, clock } from '@utils';
import { BulkWriteResult, DeleteResult } from 'mongodb';
import mongoose from 'mongoose';
import Base from '../base';
import executionContext from '../execution-context';
import DatabaseMigrations from './database-migrations';
import {
  alpacaSymbolsSchema,
  appConfigSchema,
  barFetchTimesSchema,
  barSchema,
  binanceRateLimitSchema,
  binanceSymbolsSchema,
  cmcSymbolsSchema,
  fundingPaymentSchema,
  handledStockSplitsSchema,
} from './schemas';

mongoose.set('strictQuery', true);

mongoose.plugin((schema: mongoose.Schema) =>
  schema.pre('find', function () {
    this.setOptions({ signal: executionContext.signal });
  }),
);

class Database extends Base {
  private bar: mongoose.Model<any>;
  private fundingPayment: mongoose.Model<any>;
  private alpacaSymbols: mongoose.Model<any>;
  private binanceSymbols: mongoose.Model<any>;
  private binanceRateLimit: mongoose.Model<any>;
  private cmcSymbols: mongoose.Model<any>;
  private appConfig: mongoose.Model<any>;
  private barFetchTimes: mongoose.Model<any>;
  private handledStockSplits: mongoose.Model<any>;

  constructor() {
    super();
    this.bar = mongoose.model('Bar', barSchema);
    this.fundingPayment = mongoose.model('FundingPayment', fundingPaymentSchema);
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

  public async writeBars(bars: Bar[]): Promise<void> {
    if (!bars.length) return;

    // Prevent duplicate key errors when restarting during a write.
    const bulkWriteOperations = bars.map((bar: Bar) => ({
      updateOne: {
        filter: { ...this.getBarFilter(bar.symbol, bar.timeframe, bar.exchange, bar.feed), openTime: bar.times.open },
        update: {
          $setOnInsert: {
            openPrice: bar.prices.open,
            closePrice: bar.prices.close,
            highPrice: bar.prices.high,
            lowPrice: bar.prices.low,
            volume: bar.volume,
            numberOfTrades: bar.numberOfTrades,
          },
        },
        upsert: true,
      },
    }));

    try {
      const result: BulkWriteResult = await this.bar.bulkWrite(bulkWriteOperations, { ordered: true });
      this.log(`Wrote ${result.upsertedCount} bars for ${bars[0].symbol}`);
    } catch (err) {
      this.logErr('Failed to write bars: ', err);
      throw err;
    }
  }

  public async readBars(
    symbol: string,
    timeframe: Timeframe,
    exchange: Exchange,
    newestBarCount: number,
    feed?: AlpacaFeed,
  ): Promise<Bar[]> {
    try {
      const bars = await this.bar
        .find(this.getBarFilter(symbol, timeframe, exchange, feed))
        .sort({ openTime: -1 })
        .limit(newestBarCount)
        .lean();

      if (bars.length) {
        this.log(`Read ${bars.length} bars for symbol ${symbol}`);
      } else {
        this.log('No bars found');
      }

      const mappedBars: Bar[] = bars.map((bar) => ({
        symbol: bar.symbol,
        exchange: bar.exchange,
        ...(bar.feed ? { feed: bar.feed } : {}),
        timeframe: bar.timeframe,
        times: {
          open: bar.openTime,
        },
        prices: {
          open: bar.openPrice,
          close: bar.closePrice,
          high: bar.highPrice,
          low: bar.lowPrice,
        },
        volume: bar.volume,
        numberOfTrades: bar.numberOfTrades,
        fundingRate: 0,
        backtest: { signals: [] },
      }));

      mappedBars.sort((a, b) => a.times.open - b.times.open);

      return mappedBars;
    } catch (err) {
      this.logErr(`Failed to retrieve bars for symbol "${symbol}" and timeframe "${timeframe}"`, err);
      throw err;
    }
  }

  public async readFundingPayments(exchange: Exchange, symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const documents = await this.fundingPayment.find({ exchange, symbol, time: { $gte: startTime, $lte: endTime } }).sort({ time: 1 });
    return documents.map((document) => ({ time: document.time, rate: document.rate }));
  }

  public async readLatestFundingPaymentTime(exchange: Exchange, symbol: string): Promise<number | undefined> {
    const document = await this.fundingPayment.findOne({ exchange, symbol }).sort({ time: -1 });
    return document?.time;
  }

  public async writeFundingPayments(exchange: Exchange, symbol: string, fundingPayments: FundingPayment[]): Promise<void> {
    if (!fundingPayments.length) return;

    const bulkWriteOperations = fundingPayments.map((fundingPayment: FundingPayment) => ({
      updateOne: {
        filter: { exchange, symbol, time: fundingPayment.time },
        update: { $set: { rate: fundingPayment.rate } },
        upsert: true,
      },
    }));

    await this.fundingPayment.bulkWrite(bulkWriteOperations, { ordered: true });
    this.log(`Stored ${fundingPayments.length} ${symbol} funding payments`);
  }

  public async readSymbolsWithBars(exchange: Exchange): Promise<string[]> {
    try {
      this.log(`Get all ${exchange} symbols with bars`);
      return await this.bar.distinct('symbol', { exchange }).exec();
    } catch (err) {
      this.logErr(`Failed to retrieve ${exchange} symbols with bars`, err);
      throw err;
    }
  }

  public async deleteBarHistory(symbol: string, exchange: Exchange): Promise<void> {
    try {
      await this.barFetchTimes.deleteMany({ symbol, exchange }).exec();
      await this.bar.deleteMany({ symbol, exchange }).exec();
      this.log(`Deleted the bar history of ${symbol}`);
    } catch (err) {
      this.logErr(`Failed to delete the bar history of ${symbol}`, err);
      throw err;
    }
  }

  // delete bars before a certain time too far in the past
  public async deleteOutdatedBars(): Promise<void> {
    const appConfig: DatabaseMaintenanceState | null = await this.readAppConfig();
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);
    if (appConfig && appConfig.lastOutdatedBarRemoval > oneDayAgo) return;

    this.log('Deleting outdated bars');

    try {
      const deleteConditions = Object.values(Timeframe).map((timeframe) => ({
        timeframe,
        openTime: { $lt: calcStartTime(timeframe) },
      }));

      const result: DeleteResult = await this.bar.deleteMany({
        $or: deleteConditions,
      });

      this.log(`${result.deletedCount} outdated bars deleted`);
      await this.updateLastOutdatedBarRemoval();
    } catch (err) {
      this.logErr('Failed to delete bars: ', err);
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
    try {
      const document = await this.barFetchTimes.findOne(this.getBarFilter(symbol, timeframe, exchange, feed));
      return document?.updatedAt.getTime();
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
    const migrations = new DatabaseMigrations(this.bar, this.cmcSymbols, this.barFetchTimes);
    return migrations.run();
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

  private async updateLastOutdatedBarRemoval(): Promise<void> {
    try {
      await this.appConfig.findOneAndUpdate({}, { lastOutdatedBarRemoval: new Date(clock.now()) }, { upsert: true });
      this.log(`Updated last outdated bar removal date`);
    } catch (err) {
      this.logErr(`Failed updating last outdated bar removal date`, err);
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
