# Large Trading API

Backtest any custom trading strategy on cryptos, stocks, ETFs. The code provides an infrastructure for backtesting. You may add your own custom strategies.

| Single                                     | Multi                                    |
| ------------------------------------------ | ---------------------------------------- |
| ![Single chart](.github/images/single.png) | ![Multi chart](.github/images/multi.png) |

## Projects

| Project    | Path            | Description                                                            |
| ---------- | --------------- | ---------------------------------------------------------------------- |
| `backend`  | `apps/backend`  | Node.js backend — backtesting engine                                   |
| `frontend` | `apps/frontend` | Angular frontend — charting and visualization using Lightweight Charts |

## Getting Started

### Requirements

- Node.js (e.g. 26.15.1)
- MongoDB 4.4 or newer (local or cloud)

### Setup

1. Copy [`apps/backend/_.env`](apps/backend/_.env) to `apps/backend/.env` and set `mongo_connection_string`.
   - **Binance and KuCoin** require no API key or secret.
   - **Alpaca** requires both `alpaca_api_key` and `alpaca_api_secret`.
   - **CoinMarketCap** is an optional data source for automatic symbol selection (`coinmarketcap_api_key`).
2. Install dependencies from the monorepo root:
   ```bash
   npm install
   ```
3. Start the backend:
   ```bash
   npm run b
   ```
4. Start the frontend:
   ```bash
   npm run f
   ```
5. Open [http://localhost:4200](http://localhost:4200)

## Add and use strategies

Add or use existing strategies in `apps/backend/src/strategies`. See `example.ts` for reference. The strategy will then automatically be initialized without any further todos.

## Features

### Live mode

With **live** enabled, a strategy first runs on past bars and then continues on current prices, about one per second. It uses the same code as a backtest and never places real orders.

A signal can repeat within the same bar, just like with simulated ticks. To avoid this:

- Set `state.barDone = true` to stop until the next bar, see [`rsi.ts`](apps/backend/src/strategies/rsi.ts).
- Give a signal a `uniqueIdentifier` to count it only once per bar, see [`bb.ts`](apps/backend/src/strategies/bb.ts).

### Simulated ticks

A bar only tells its open, high, low and close, not how the price moved in between. With **simulate ticks** enabled, a backtest runs through every bar tick by tick, like live mode. The ticks follow the price inside real bars from the past that looked alike. See [examples for all types of bars](.github/images/ticks).

## Notes

- This repo has merged into a monorepo with the frontend
- Breaking changes on June 14 2026: Bars now store with exchange as "bar" instead of "kline". Drop your database and re-init it if you had it before this date.
- Breaking changes on August 2 2026: Everything is now stepified, a backtest only calculates 1 step at a time and only has access to past bars. This prevents lookahead and increases performance. Also enables eventual live trading/screener.
- Breaking changes on December 16 2026: Introduced live mode, funding rate and various other improvements. You can keep your mongo data from before. Live mode shares the code with backtests in order to be aligned and not having to write separate logic for trading.

## Questions

Feel free to open an issue or start a discussion for questions, ideas, or anything else.
