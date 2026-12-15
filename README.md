# Large Trading API

Backtest any custom trading strategy on cryptos, stocks, ETFs. The code provides an infrastructure for backtesting. You may add your own custom strategies.

| Single                                                 | Multi                                                |
| ------------------------------------------------------ | ---------------------------------------------------- |
| ![Single chart](libs/shared/github-content/single.png) | ![Multi chart](libs/shared/github-content/multi.png) |

## Projects

| Project                      | Path                              | Description                                                            |
| ---------------------------- | --------------------------------- | ---------------------------------------------------------------------- |
| `large-trading-api`          | `apps/large-trading-api`          | Node.js backend — backtesting engine                                   |
| `large-trading-api-frontend` | `apps/large-trading-api-frontend` | Angular frontend — charting and visualization using Lightweight Charts |

## Getting Started

### Requirements

- Node.js (e.g. 24.19.0)
- MongoDB (local or cloud)
- API keys for at least one exchange: Binance, KuCoin, or Alpaca (Binance + Alpaca recommended for full ticker coverage)

### Setup

1. Add credentials of at least 1 exchange and MongoDB connection string to `apps/large-trading-api/.env` (copy from `apps/large-trading-api/_.env`)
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

## Add and use backtests

1. Add or use existing backtests in `apps/large-trading-api/src/strategies` — see `example.ts` for reference
2. Add strategy to the Strategy enum in `libs/shared/src/lib/interfaces.ts` and make sure the value is the exact same name as your strategy class. Your strategy class will then be instantiated automatically.
3. Add strategy to `apps/large-trading-api-frontend/src/app/strategy-configs.ts` which contains the variable parameters sent over the API

## Notes

- This repo has merged into a monorepo with the frontend
- Breaking changes on June 14 2026: Bars now store with exchange as "bar" instead of "kline". Drop your database and re-init it if you had it before this date.
- Breaking changes on August 2 2026: Everything is now stepified, a backtest only calculates 1 step at a time and only has access to past bars. This prevents lookahead and increases performance. Also enables eventual live trading/screener.
- Breaking changes on December 16 2026: Introduced live mode, funding rate and various other improvements. You can keep your mongo data from before. Live mode shares the code with backtests in order to be aligned and not having to write separate logic for trading.

## Questions

Feel free to open an issue or start a discussion for questions, ideas, or anything else.
