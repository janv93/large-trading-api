import mongoose from 'mongoose';
import Base from '../base';
import clientDisconnect from '../client-disconnect';
import clock from '@clock';
import { MS_PER_DAY } from '@constants';
import { AlpacaFeed, Bar, Exchange, Timeframe } from '@shared';
import { DatabaseMaintenanceState, FundingPayment } from '@interfaces';
import {
  BarSchema,
  AlpacaSymbolsSchema,
  AppConfigSchema,
  CmcTickersSchema as CmcTickersSchema,
  BinanceSymbolsSchema,
  BinanceRateLimitSchema,
  BarFetchTimesSchema,
  FundingPaymentSchema,
} from './schemas';
import { DeleteResult } from 'mongodb';
import { calcStartTime } from '@utils';

mongoose.set('strictQuery', true);

mongoose.plugin((schema: mongoose.Schema) =>
  schema.pre('find', function () {
    this.setOptions({ signal: clientDisconnect.signal });
  }),
);

class Database extends Base {
  private bar: mongoose.Model<any>;
  private fundingPayment: mongoose.Model<any>;
  private alpacaSymbols: mongoose.Model<any>;
  private binanceSymbols: mongoose.Model<any>;
  private binanceRateLimit: mongoose.Model<any>;
  private cmcTickers: mongoose.Model<any>;
  private appConfig: mongoose.Model<any>;
  private barFetchTimes: mongoose.Model<any>;

  constructor() {
    super();
    this.bar = mongoose.model('Bar', BarSchema);
    this.fundingPayment = mongoose.model('FundingPayment', FundingPaymentSchema);
    this.alpacaSymbols = mongoose.model('AlpacaSymbols', AlpacaSymbolsSchema);
    this.binanceSymbols = mongoose.model('BinanceSymbols', BinanceSymbolsSchema);
    this.binanceRateLimit = mongoose.model('BinanceRateLimit', BinanceRateLimitSchema);
    this.cmcTickers = mongoose.model('CmcTickers', CmcTickersSchema);
    this.appConfig = mongoose.model('AppConfig', AppConfigSchema);
    this.barFetchTimes = mongoose.model('BarFetchTimes', BarFetchTimesSchema);
  }

  public async init(): Promise<void> {
    try {
      await mongoose.connect(process.env.mongo_connection_string as string);
      this.log('Mongo connected');

      await this.bar.createIndexes().catch(async (err: any) => {
        const isDuplicateKeyError: boolean = err.code === 11000;
        if (!isDuplicateKeyError) throw err;
        await this.deleteDuplicateBars();
        await this.bar.createIndexes();
      });
    } catch (err) {
      this.logErr(err);
      throw err;
    }
  }

  public async writeBars(bars: Bar[]): Promise<void> {
    if (bars.length === 0) {
      this.log('0 bars to write. Exiting...');
      return;
    } else {
      // check if doc with "filter" props exists. if not, adds doc with "filter" and "$setOnInsert" properties combined
      const bulkWriteOperations = bars.map((bar) => ({
        updateOne: {
          filter: {
            symbol: bar.symbol,
            exchange: bar.exchange,
            ...(bar.feed ? { feed: bar.feed } : { feed: { $exists: false } }),
            timeframe: bar.timeframe,
            openTime: bar.times.open,
          },
          update: {
            $setOnInsert: {
              ...(bar.feed ? { feed: bar.feed } : {}),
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
        await this.bar.bulkWrite(bulkWriteOperations, { ordered: false, writeConcern: { w: 0 } });
        this.log(`Wrote <= ${bars.length} bars`);
      } catch (err) {
        this.logErr('Failed to write bars: ', err);
        throw err;
      }
    }
  }

  public async readBars(symbol: string, timeframe: Timeframe, exchange: Exchange, feed?: AlpacaFeed): Promise<Bar[]> {
    try {
      const bars = await this.bar.find({ symbol, timeframe, exchange, ...(feed ? { feed } : { feed: { $exists: false } }) }).lean();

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

  public async deleteAllBarsWithSymbol(symbol: string, exchange: Exchange): Promise<void> {
    try {
      await this.bar.deleteMany({ symbol, exchange }).exec();
      this.log(`Delete all bars of symbol ${symbol}`);
    } catch (err) {
      this.logErr(`Failed deleting all bars of symbol ${symbol}`);
      throw err;
    }
  }

  // delete bars before a certain time too far in the past
  public async deleteOutdatedBars(): Promise<number | null> {
    const appConfig: DatabaseMaintenanceState | null = await this.readAppConfig();
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);

    if (appConfig && appConfig.lastOutdatedBarRemoval > oneDayAgo) {
      return null;
    }

    this.log('Deleting outdated bars');

    try {
      const deleteConditions = Object.values(Timeframe).map((timeframe) => ({
        timeframe,
        openTime: { $lt: calcStartTime(timeframe) },
      }));

      const result: DeleteResult = await this.bar.deleteMany({
        $or: deleteConditions,
      });

      const totalDeleted = result.deletedCount;
      this.log(`${totalDeleted} outdated bars deleted`);
      await this.updateLastOutdatedBarRemoval();
      return totalDeleted;
    } catch (err) {
      this.logErr('Failed to delete bars: ', err);
      throw err;
    }
  }

  public async readAlpacaSymbolsIfUpToDate(): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);

    try {
      const document = await this.alpacaSymbols.findOne({});

      if (document && document.updatedAt < oneDayAgo) {
        this.log(`Alpaca symbols outdated`);
        return null;
      }

      this.log(`Read alpaca symbols`);
      return document ? document.symbols : null;
    } catch (err) {
      this.logErr(`Failed to retrieve alpaca symbols`, err);
      throw err;
    }
  }

  public async updateAlpacaSymbols(symbols: string[]): Promise<void> {
    try {
      await this.alpacaSymbols.findOneAndUpdate({}, { symbols, updatedAt: new Date(clock.now()) }, { upsert: true });
      this.log(`Updated alpaca symbols`);
    } catch (err) {
      this.logErr('Failed to update alpaca symbols: ', err);
      throw err;
    }
  }

  public async readBinanceSymbolsIfUpToDate(): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);

    try {
      const document = await this.binanceSymbols.findOne({});

      if (document && document.updatedAt < oneDayAgo) {
        this.log(`Binance symbols outdated`);
        return null;
      }

      this.log(`Read binance symbols`);
      return document ? document.symbols : null;
    } catch (err) {
      this.logErr(`Failed to retrieve binance symbols`, err);
      throw err;
    }
  }

  public async updateBinanceSymbols(symbols: string[]): Promise<void> {
    try {
      await this.binanceSymbols.findOneAndUpdate({}, { symbols, updatedAt: new Date(clock.now()) }, { upsert: true });
      this.log(`Updated binance symbols`);
    } catch (err) {
      this.logErr('Failed to update binance symbols: ', err);
      throw err;
    }
  }

  public async readBinanceRateLimit(): Promise<any> {
    return this.binanceRateLimit.findOne({}).lean();
  }

  public async updateBinanceRateLimit(rateLimit: any): Promise<void> {
    const { interval, intervalNum, limit } = rateLimit;
    await this.binanceRateLimit.findOneAndUpdate({}, { interval, intervalNum, limit, updatedAt: new Date(clock.now()) }, { upsert: true });
  }

  public async readCmcTickersIfUpToDate(): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(clock.now() - MS_PER_DAY);

    try {
      const document = await this.cmcTickers.findOne({});

      if (document && document.updatedAt < oneDayAgo) {
        this.log(`CMC tickers outdated`);
        return null;
      }

      this.log(`Read CMC tickers`);
      return document ? document.tickers : null;
    } catch (err) {
      this.logErr(`Failed to retrieve CMC tickers`, err);
      throw err;
    }
  }

  public async updateCmcTickers(tickers: string[]): Promise<void> {
    try {
      await this.cmcTickers.findOneAndUpdate({}, { tickers, updatedAt: new Date(clock.now()) }, { upsert: true });
      this.log(`Updated CMC tickers`);
    } catch (err) {
      this.logErr('Failed to update CMC tickers: ', err);
      throw err;
    }
  }

  public async readBarFetchTime(symbol: string, timeframe: string, exchange: Exchange, feed?: AlpacaFeed): Promise<number | undefined> {
    try {
      const document = await this.barFetchTimes.findOne({
        symbol,
        timeframe,
        exchange,
        ...(feed ? { feed } : { feed: { $exists: false } }),
      });

      return document ? new Date(document.updatedAt).getTime() : undefined;
    } catch (err) {
      this.logErr(`Failed to get bar fetch time for ${symbol}`, err);
      return undefined;
    }
  }

  public async updateBarFetchTime(symbol: string, timeframe: string, exchange: Exchange, feed?: AlpacaFeed): Promise<void> {
    try {
      const filter = { symbol, timeframe, exchange, ...(feed ? { feed } : { feed: { $exists: false } }) };
      const update = { $set: { updatedAt: new Date(clock.now()), ...(feed ? { feed } : {}) } };
      await this.barFetchTimes.findOneAndUpdate(filter, update, { upsert: true });
    } catch (err) {
      this.logErr(`Failed to update bar fetch time for ${symbol}`, err);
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
      this.logErr(`Failed setting stock split cleanup flag`);
      throw err;
    }
  }

  private async updateLastOutdatedBarRemoval(): Promise<void> {
    try {
      await this.appConfig.findOneAndUpdate({}, { lastOutdatedBarRemoval: new Date(clock.now()) }, { upsert: true });
      this.log(`Updated last outdated bar removal date`);
    } catch (err) {
      this.logErr(`Failed updating last outdated bar removal date`);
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
}

export default new Database(); // singleton
