# Exchanges

## Alpaca Pages Below One Day

Alpaca builds stock bars shorter than one day from its minute bars at the time of the request, and one page of a response covers only about 10000 minute bars, whatever limit the request asks for. A page of hour bars therefore holds only about 170 to 260 bars, depending on how much the stock traded in that period. Downloading years of such bars for many stocks takes thousands of requests, so with the 200 requests per minute of Alpaca's free plan, a first download of many stocks waits for the rate limit several times.

Day bars and longer do not come from minute bars and arrive in full pages, as do all bars from Binance and KuCoin.

Alpaca does not document this; it was measured in December 2026.

## When a Bar Is Final

A backtest should see the same history on a repeat run. It uses only bars ready to store, because an extra bar returned by one download could otherwise disappear on the next run. Live trading needs the newest completed bars straight away. A later download can store them once they are final.

Binance and KuCoin can still update a bar after it closes. In December 2026, their one-minute bars changed for up to 10 seconds after closing, and different servers could return different versions. We allow 30 seconds for these updates and use the same margin for IEX.

Alpaca's free plan delays SIP data by 15 minutes. We allow the full delay after a bar closes because we have not verified whether bars returned sooner include every trade.

## When to Download Again

Repeated backtests share stored bars to avoid sending frequent requests to the exchange. We measure the wait from the start of the last successful download because a delayed feed or a quiet stock can make the latest bar look old even just after a download. Live trading needs fresh prices on every start.

After the wait, a backtest only needs another download if a bar has become final since the last check and the market was open during that bar.

A stock can go hours without trading while the market is open. The newest stored bar then stays the same even after a successful download. We save the download time so repeated backtests don't keep checking those same hours.

We use the start time because the exchange may omit bars that become available while the download is running.

Downloads resume from the newest stored bar. Saving bars in chronological order and stopping at the first write error keeps that starting point safe. Otherwise a newer bar could hide a gap left by a failed write.

Stocks on the same feed share a trading calendar. Loading both calendars at startup lets stocks load independently and keeps calendar requests out of live trading. For SIP we use Nasdaq's calendar, including overnight trading. IEX has shorter sessions and no overnight trading. Each feed follows its own calendar so that weekends, holidays and early closes do not trigger needless requests.

## Stock Splits

Alpaca adjusts historical prices for splits. Mixing prices from before and after an adjustment would distort a backtest. A new split therefore invalidates every feed and timeframe for that stock. A stock can appear only once per run, even across feeds, so one load cannot reuse bars another has just discarded.

Alpaca can report a split late. Each search overlaps the previous one, and we remember handled split IDs so that repeated reports do not trigger repeated downloads. A split counts as handled only after the old history has been cleared. The first download also checks for recent splits so that the next download can keep its freshly adjusted history.
