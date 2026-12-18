import mongoose from 'mongoose';

export const BarSchema = new mongoose.Schema({
  symbol: {
    type: String,
    required: true,
    index: true,
  },
  exchange: {
    type: String,
    required: true,
    index: true,
  },
  feed: {
    type: String,
    required: false,
    index: true,
  },
  timeframe: {
    type: String,
    required: true,
    index: true,
  },
  openPrice: {
    type: Number,
    required: true,
  },
  closePrice: {
    type: Number,
    required: true,
  },
  highPrice: {
    type: Number,
    required: true,
  },
  lowPrice: {
    type: Number,
    required: true,
  },
  openTime: {
    type: Number,
    required: true,
    index: true,
  },
  volume: {
    type: Number,
    required: true,
  },
  numberOfTrades: {
    type: Number,
    required: false,
  },
});

BarSchema.set('autoIndex', false);
BarSchema.index({ exchange: 1, symbol: 1, feed: 1, timeframe: 1, openTime: 1 }, { unique: true });

export const FundingPaymentSchema = new mongoose.Schema({
  exchange: {
    type: String,
    required: true,
  },
  symbol: {
    type: String,
    required: true,
  },
  time: {
    type: Number,
    required: true,
  },
  rate: {
    type: Number,
    required: true,
  },
});

FundingPaymentSchema.index({ exchange: 1, symbol: 1, time: 1 }, { unique: true });

export const AlpacaSymbolsSchema = new mongoose.Schema(
  {
    symbols: [
      {
        type: String,
        required: true,
      },
    ],
  },
  { timestamps: true },
);

export const BinanceSymbolsSchema = new mongoose.Schema(
  {
    symbols: [
      {
        type: String,
        required: true,
      },
    ],
  },
  { timestamps: true },
);

export const BinanceRateLimitSchema = new mongoose.Schema(
  {
    interval: {
      type: String,
      required: true,
    },
    intervalNum: {
      type: Number,
      required: true,
    },
    limit: {
      type: Number,
      required: true,
    },
  },
  { timestamps: true },
);

export const CmcTickersSchema = new mongoose.Schema(
  {
    tickers: [
      {
        type: String,
        required: true,
      },
    ],
  },
  { timestamps: true },
);

export const AppConfigSchema = new mongoose.Schema({
  lastOutdatedBarRemoval: {
    type: Date,
    required: true,
  },
  hadStockSplitCleanup: {
    type: Boolean,
  },
});

export const BarFetchTimesSchema = new mongoose.Schema(
  {
    symbol: {
      type: String,
      required: true,
      index: true,
    },
    exchange: {
      type: String,
      required: true,
      index: true,
    },
    feed: {
      type: String,
      required: false,
      index: true,
    },
    timeframe: {
      type: String,
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);
