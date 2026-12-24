import mongoose from 'mongoose';

export const barBlockSchema = new mongoose.Schema({
  exchange: {
    type: String,
    required: true,
  },
  symbol: {
    type: String,
    required: true,
  },
  feed: {
    type: String,
    required: false,
  },
  timeframe: {
    type: String,
    required: true,
  },
  firstOpenTime: {
    type: Number,
    required: true,
  },
  lastOpenTime: {
    type: Number,
    required: true,
  },
  openTimes: {
    type: Buffer,
    required: true,
  },
  openPrices: {
    type: Buffer,
    required: true,
  },
  highPrices: {
    type: Buffer,
    required: true,
  },
  lowPrices: {
    type: Buffer,
    required: true,
  },
  closePrices: {
    type: Buffer,
    required: true,
  },
  volumes: {
    type: Buffer,
    required: true,
  },
  tradeCounts: {
    type: Buffer,
    required: false,
  },
});

barBlockSchema.index({ exchange: 1, symbol: 1, feed: 1, timeframe: 1, firstOpenTime: 1 }, { unique: true });
barBlockSchema.index({ timeframe: 1, lastOpenTime: 1 });

export const fundingPaymentSchema = new mongoose.Schema({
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

fundingPaymentSchema.index({ exchange: 1, symbol: 1, time: 1 }, { unique: true });

function createSymbolListSchema(): mongoose.Schema {
  return new mongoose.Schema(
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
}

export const alpacaSymbolsSchema = createSymbolListSchema();

export const binanceSymbolsSchema = createSymbolListSchema();

export const cmcSymbolsSchema = createSymbolListSchema();

export const binanceRateLimitSchema = new mongoose.Schema(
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

export const appConfigSchema = new mongoose.Schema({
  lastOutdatedBarRemoval: {
    type: Date,
    required: true,
  },
  hadStockSplitCleanup: {
    type: Boolean,
  },
});

export const handledStockSplitsSchema = new mongoose.Schema({
  splitId: {
    type: String,
    required: true,
    unique: true,
  },
  symbol: {
    type: String,
    required: true,
    index: true,
  },
});

export const barFetchTimesSchema = new mongoose.Schema({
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
  updatedAt: {
    type: Date,
    required: true,
  },
});
