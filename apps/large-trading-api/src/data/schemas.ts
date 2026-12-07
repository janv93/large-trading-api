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
  fundingRate: {
    type: Number,
    required: false,
  },
});

export const TweetSchema = new mongoose.Schema({
  id: {
    type: Number,
    required: true,
    index: true,
  },
  time: {
    type: Number,
    required: true,
    index: true,
  },
  text: {
    type: String,
    required: true,
  },
  symbols: [
    {
      symbol: {
        type: String,
        required: true,
        index: true,
      },
      originalSymbol: {
        type: String,
        required: true,
        index: true,
      },
      sentiments: [
        {
          sentiment: {
            type: mongoose.Schema.Types.Mixed, // number or string, depending on strategy
            required: false,
            index: true,
          },
          model: {
            type: String,
            required: false,
            index: true,
          },
        },
      ],
    },
  ],
});

export const TwitterUserTimelineSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      index: true,
    },
    tweets: [TweetSchema],
  },
  { timestamps: true },
);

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
