import mongoose from 'mongoose';

mongoose.Schema.Types.Buffer.checkRequired((value: unknown) => value instanceof Uint8Array);

export const barBlockSchema = new mongoose.Schema(
  {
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
    startTime: {
      type: Number,
      required: true,
    },
    endTime: {
      type: Number,
      required: true,
    },
    barCount: {
      type: Number,
      required: true,
    },
    lastOpenTime: {
      type: Number,
      required: false,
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
  },
  { autoIndex: false },
);

barBlockSchema.index({ exchange: 1, symbol: 1, feed: 1, timeframe: 1, startTime: 1 }, { unique: true });
barBlockSchema.index({ exchange: 1, symbol: 1, timeframe: 1, feed: 1, startTime: 1, endTime: 1, barCount: 1, lastOpenTime: 1 });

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

export const fundingRangeSchema = new mongoose.Schema({
  exchange: {
    type: String,
    required: true,
  },
  symbol: {
    type: String,
    required: true,
  },
  startTime: {
    type: Number,
    required: true,
  },
  endTime: {
    type: Number,
    required: true,
  },
});

fundingRangeSchema.index({ exchange: 1, symbol: 1, startTime: 1 });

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
