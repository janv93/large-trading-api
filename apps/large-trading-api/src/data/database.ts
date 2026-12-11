import mongoose from 'mongoose';
import Base from '../base';
import { calcStartTime } from '@shared';
import {
  AlpacaFeed,
  DatabaseMaintenanceState,
  Bar,
  Exchange,
  FundingPayment,
  Timeframe,
  Tweet,
  TweetSentiment,
  TwitterTimeline,
} from '@shared';
import {
  BarSchema,
  AlpacaSymbolsSchema,
  TwitterUserTimelineSchema,
  AppConfigSchema,
  CmcTickersSchema as CmcTickersSchema,
  BinanceSymbolsSchema,
  BarFetchTimesSchema,
  FundingPaymentSchema,
} from './schemas';
import { DeleteResult } from 'mongodb';

mongoose.set('strictQuery', true);

class Database extends Base {
  private bar: mongoose.Model<any>;
  private fundingPayment: mongoose.Model<any>;
  private twitterUserTimeline: mongoose.Model<any>;
  private alpacaSymbols: mongoose.Model<any>;
  private binanceSymbols: mongoose.Model<any>;
  private cmcTickers: mongoose.Model<any>;
  private appConfig: mongoose.Model<any>;
  private barFetchTimes: mongoose.Model<any>;

  constructor() {
    super();
    this.init();
    this.bar = mongoose.model('Bar', BarSchema);
    this.fundingPayment = mongoose.model('FundingPayment', FundingPaymentSchema);
    this.twitterUserTimeline = mongoose.model('TwitterUserTimeline', TwitterUserTimelineSchema);
    this.alpacaSymbols = mongoose.model('AlpacaSymbols', AlpacaSymbolsSchema);
    this.binanceSymbols = mongoose.model('BinanceSymbols', BinanceSymbolsSchema);
    this.cmcTickers = mongoose.model('CmcTickers', CmcTickersSchema);
    this.appConfig = mongoose.model('AppConfig', AppConfigSchema);
    this.barFetchTimes = mongoose.model('BarFetchTimes', BarFetchTimesSchema);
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
      const bars = await this.bar.find({ symbol, timeframe, exchange, ...(feed ? { feed } : { feed: { $exists: false } }) });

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

  public async readLatestFundingPaymentTimes(exchange: Exchange, symbol: string, count: number): Promise<number[]> {
    const documents = await this.fundingPayment.find({ exchange, symbol }).sort({ time: -1 }).limit(count);
    return documents.map((document) => document.time);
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

  public async readAllUniqueSymbols(): Promise<string[]> {
    try {
      this.log(`Get all unique Symbols`);
      return await this.bar.distinct('symbol').exec();
    } catch (err) {
      this.logErr(`Failed to retrieve unique symbols`, err);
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
    const oneDayAgo: Date = new Date(Date.now() - 24 * 60 * 60 * 1000);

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

  public async writeTweetSentiments(sentiments: TweetSentiment[]): Promise<void> {
    this.log(`Writing up to ${sentiments.length} sentiments...`);

    try {
      const timelines = await this.twitterUserTimeline.find();
      let newSentiments = 0;

      await Promise.all(
        timelines.map(async (timeline) => {
          sentiments.forEach((sentiment) => {
            const tweet = timeline.tweets.find((tweet) => tweet.id === sentiment.id);

            if (tweet) {
              const symbol = tweet.symbols.find((symbol) => symbol.symbol === sentiment.symbol);
              if (!symbol) return;
              const sentimentAlreadyExists = symbol.sentiments.find(
                (s) => s.sentiment === sentiment.sentiment && s.model === sentiment.model,
              );

              if (!sentimentAlreadyExists && sentiment.sentiment) {
                symbol.sentiments.push({ sentiment: sentiment.sentiment, model: sentiment.model });
                newSentiments++;
              }
            }
          });

          await timeline.save();
        }),
      );

      this.log(`Done writing ${newSentiments} sentiments`);
    } catch (err) {
      this.logErr(`Failed to write sentiments: `, err);
    }
  }

  // single sentiment
  public async readTweetSentiment(tweetId: number, symbol: string, model: string): Promise<number> {
    try {
      const timeline = await this.twitterUserTimeline.findOne({ 'tweets.id': tweetId });
      if (!timeline) return 0;
      const tweet = timeline.tweets.find((t) => t.id === tweetId);
      if (!tweet) return 0;
      const tweetSymbol = tweet.symbols.find((s) => s.symbol === symbol);
      const sentiment = tweetSymbol?.sentiments.find((s) => s.model === model)?.sentiment || 0;
      return sentiment;
    } catch (err) {
      this.logErr(`Failed to retrieve sentiment for tweet "${tweetId}", symbol "${symbol}" and model "${model}"`, err);
      throw err;
    }
  }

  public async writeTwitterUserTimeline(userId: string, tweets: Tweet[]): Promise<void> {
    if (tweets.length === 0) {
      this.log('0 tweets to write. Exiting...');
      return;
    } else {
      this.log(`Writing ${tweets.length} tweets for user ${userId}...`);

      const tweetDocuments = tweets.map((tweet) => ({
        id: tweet.id,
        time: tweet.time,
        text: tweet.text,
        symbols: tweet.symbols.map((s) => ({ symbol: s.symbol, originalSymbol: s.originalSymbol, sentiments: [] })),
      }));

      const userDocument = {
        id: userId,
        tweets: tweetDocuments,
      };

      try {
        await this.twitterUserTimeline.create(userDocument);
        this.log(`Done writing tweets`);
      } catch (err) {
        this.logErr(`Failed to write tweets for user ${userId}: `, err);
        throw err;
      }
    }
  }

  public async readTwitterUserTimeline(userId: string): Promise<TwitterTimeline | null> {
    this.log(`Reading Twitter user ${userId}...`);

    try {
      const user = await this.twitterUserTimeline.findOne({ id: userId });

      if (user) {
        this.log(`Read Twitter user`);

        const mappedTweets = user.tweets.map((tweet) => ({
          id: tweet.id,
          time: tweet.time,
          text: tweet.text,
          symbols: tweet.symbols,
        }));

        mappedTweets.sort((a, b) => a.time - b.time);

        return {
          id: user.id,
          tweets: mappedTweets,
        };
      } else {
        this.log(`Twitter user ${userId} not found`);
        return null;
      }
    } catch (err) {
      this.logErr(`Failed to retrieve Twitter user ${userId}: `, err);
      throw err;
    }
  }

  public async updateTwitterUserTweets(userId: string, newTweets: Tweet[]): Promise<void> {
    this.log(`Updating tweets for Twitter user ${userId}...`);

    try {
      const user = await this.twitterUserTimeline.findOne({ id: userId });

      if (user) {
        user.tweets = newTweets.map((tweet) => ({
          id: tweet.id,
          time: tweet.time,
          text: tweet.text,
          symbols: tweet.symbols,
        }));

        await user.save();

        this.log(`Updated tweets for Twitter user ${userId}`);
      } else {
        this.log(`Twitter user ${userId} not found`);
      }
    } catch (err) {
      this.logErr(`Failed to update tweets for Twitter user ${userId}: `, err);
      throw err;
    }
  }

  public async readLatestTwitterChangeTime(): Promise<number> {
    const latest = await this.twitterUserTimeline.findOne().sort({ updatedAt: -1 });

    if (latest) {
      const latestTimestamp = new Date(latest.updatedAt).getTime();
      return latestTimestamp;
    } else {
      return 0;
    }
  }

  public async readAlpacaSymbolsIfUpToDate(): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(Date.now() - 24 * 60 * 60 * 1000);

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
      await this.alpacaSymbols.findOneAndUpdate({}, { symbols, updatedAt: new Date() }, { upsert: true });
      this.log(`Updated alpaca symbols`);
    } catch (err) {
      this.logErr('Failed to update alpaca symbols: ', err);
      throw err;
    }
  }

  public async readBinanceSymbolsIfUpToDate(): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(Date.now() - 24 * 60 * 60 * 1000);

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
      await this.binanceSymbols.findOneAndUpdate({}, { symbols, updatedAt: new Date() }, { upsert: true });
      this.log(`Updated binance symbols`);
    } catch (err) {
      this.logErr('Failed to update binance symbols: ', err);
      throw err;
    }
  }

  public async readCmcTickersIfUpToDate(): Promise<string[] | null> {
    const oneDayAgo: Date = new Date(Date.now() - 24 * 60 * 60 * 1000);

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
      await this.cmcTickers.findOneAndUpdate({}, { tickers, updatedAt: new Date() }, { upsert: true });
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
      const update = { $set: { updatedAt: new Date(), ...(feed ? { feed } : {}) } };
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
      await this.appConfig.findOneAndUpdate({}, { lastOutdatedBarRemoval: new Date() }, { upsert: true });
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

  private async init() {
    try {
      await mongoose.connect(process.env.mongo_connection_string as string);
      this.log('Mongo connected');
    } catch (err) {
      this.logErr(err);
      throw err;
    }
  }
}

export default new Database(); // singleton
