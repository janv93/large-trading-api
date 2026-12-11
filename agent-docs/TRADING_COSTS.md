# Trading Costs

A trade costs more than the exchange fee. An order that fills immediately buys at the asking price and sells at the bid, so it also pays about half the spread between them. The app has no spread data, so its commission setting stands for both together.

The default of 0.06% per trade comes from public exchange data checked in December 2026. Kraken charges 0.05%, and Kucoin and Bitget 0.06%, for orders that fill immediately, and heavily traded crypto and stock futures on Binance, Bybit, Bitget and OKX had spreads of only 0.001–0.014%.

The default only fits heavily traded tickers. Cheap or rarely traded ones can cost far more: a US stock's price cannot move by less than a cent, so at $2 half of that spread alone is 0.25% per trade. The app deliberately does not detect such tickers, so backtests on them look better than real trading would. Raising the commission setting shows whether a result still holds.

Futures that never expire add a cost the fee does not cover: every few hours, longs pay shorts a share of their position's value, or shorts pay longs, depending on the market. This funding swings far more than any fee. For BTC on Binance, the monthly average ranged from slightly negative to about 0.26% per day between 2020 and 2026, and it is highest in strong bull markets, exactly when trend strategies hold longs. A fixed estimate would therefore be wrong when it matters most, so the app uses the exchanges' real funding history.

Funding is market data like a price, so it is part of the bar: each bar holds the funding paid during it, and a bar without a payment holds 0. The payments are stored per symbol rather than on the bars, because they do not depend on the timeframe, and Binance allows only 100 funding history requests per 5 minutes, which downloading the same history again for every timeframe would use up. Every position open at the start of a bar pays that bar's funding on its value at that moment. The funding is charged only in the next bar, because live trading learns it only after the bar has closed, and backtests charge it the same way so that both agree; the last bar of a backtest therefore pays no funding.
