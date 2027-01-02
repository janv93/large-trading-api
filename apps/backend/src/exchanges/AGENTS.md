# Exchanges

## Downloads in Parallel

An exchange returns a limited number of bars per request. Following a response to the next one would force requests to run one after another, because each start is only known once the previous response has arrived. Missing bars are therefore divided into time ranges that are known in advance, so all requests can run at the same time. A range normally fits into one response. Only busy stocks can have more bars in it, because Alpaca also returns overnight bars since December 2026. The rest is then requested afterwards. Shorter ranges would not make this unnecessary, because trading hours can change again, and they would need more requests for all older bars.

Neighboring time ranges share no moment, so no bar arrives twice.

The number of requests running at once is limited. Otherwise a long history of many symbols would leave thousands of requests waiting for the exchange's limit, and all of them would check it again whenever one finishes. This keeps the app so busy that the download gets slower.

The number of bars in a time range is not known for stocks, because of nights, weekends, holidays and minutes without a trade. The app therefore first goes back as far as it would have to if the symbol always traded. If that gives too few bars, it goes back twice as far each time. An estimate from the bars that are already stored would not be better, because a long pause makes a symbol look as if it rarely trades.

Going back through a pause of months this way would take hundreds of requests and load far too many bars from before it. When the app reaches a time without bars, it therefore asks for the newest bars before that time.

## Archives of Binance and KuCoin

Binance and KuCoin also publish their history as files. Downloading them does not count towards the request limits, while a long history of short bars requested from the exchange spends most of its download time waiting for them. Files are therefore used for long histories of short bars, and the rest comes from the exchange. Alpaca has no such files.

The files are made for whole months or days and appear a day or more later, so the newest bars always come from the exchange. A range that fits into one request comes from there too, because one request is faster than several files. Files that would hold only a few bars are not used, because the exchange returns the same bars with far fewer downloads.

A missing file is normal, for example for the newest days or before a symbol was listed. Any other error stops the run like a failed request. Asking the exchange instead would hide that the archive no longer works, and the downloads would quietly become slow again.

In January 2027, the files of about 40 Binance and 40 KuCoin symbols were compared with the exchanges' own bars. The files are not always right:

- Some of Binance's month files miss days that its day files contain. Binance returns a bar even for a time without trades, so a day with fewer bars than expected is known to be incomplete.
- On 7 days, a few bars differ from the exchange's own, and sometimes it is the exchange whose bars are wrong. The worst day is 2024-10-28, when Binance's files are wrong for about 75 minutes, by up to 3 % in the checked symbols. This is rare enough to accept. A list of these days would have to be maintained by hand, and a comparison with the exchange's day bars would not find them.
- KuCoin's files are not sorted, and since 2025-09-29 their volume is exactly twice the volume of the same trades. KuCoin has no bar for a time without trades, so a missing bar cannot be noticed.

The files of both exchanges can go back further than the exchange itself, but the history still starts where the exchange's own history starts:

- KuCoin's files go back to 2023, while the exchange returns short bars only for about the last 2 years. For older bars, the exchange could neither replace a missing file nor find the newest bars before a pause, so they would need special cases. Only about a third of the symbols traded back then, and Binance has longer histories of short bars.
- Binance's files can hold bars of an earlier listing, for example under ICPUSDT.

Binance's funding comes from files too, because its limit for funding requests is especially low (see [agent-docs/TRADING_COSTS.md](../../../../agent-docs/TRADING_COSTS.md)). KuCoin has only one funding file per day with a few payments each, so its funding comes from the exchange.

## Alpaca Responses Below One Day

Alpaca builds stock bars shorter than one day from its minute bars at the time of the request, and one response covers only about 10000 minute bars, whatever limit the request asks for. A response with hour bars therefore holds only about 170 to 260 bars, depending on how much the stock traded in that period. Downloading years of such bars for many stocks takes thousands of requests, so with the 200 requests per minute of Alpaca's free plan, a first download of many stocks waits for the rate limit several times.

Day bars and longer do not come from minute bars and arrive in full responses, as do all bars from Binance and KuCoin. This is why a time range for them can be much longer.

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

A download that fails or is stopped leaves only a gap, because a time range counts as downloaded only together with its bars. The next run downloads what is still missing. The bars of a symbol are stored only after all its requests have finished. Otherwise one failed request could end the run while other bars are still being stored, and the next run could store the same bars again.

An exchange can publish its newest bars or a funding payment late. Every download therefore starts again right after the newest stored bar, or from nothing if no bar is stored yet, and funding counts as downloaded only up to the last payment that arrived. Otherwise a late bar or payment would stay missing for good.

A stock can stop trading for months or for good. Asking for all of that time again would take over 100 requests on every run, although there is nothing to find. When the time since the newest stored bar does not fit into one request, the app therefore asks for the newest bars, however old they are. Live trading needs every bar since the last one, so it first asks when the next bar comes.

Live trading needs the funding of one bar at a time. If only the time of that bar counted as downloaded, the next backtest would have to ask for the time between all payments again. New funding is therefore requested from the last stored payment on, as long as that fits into the same request.

Stocks on the same feed share a trading calendar. Loading both calendars at startup lets stocks load independently and keeps calendar requests out of live trading. For SIP we use Nasdaq's calendar, including overnight trading. IEX has shorter sessions and no overnight trading. Each feed follows its own calendar so that weekends, holidays and early closes do not trigger needless requests.

## Stock Splits

Alpaca adjusts historical prices for splits. Mixing prices from before and after an adjustment would distort a backtest. A new split therefore invalidates every feed and timeframe for that stock. A stock can appear only once per run, even across feeds, so one load cannot reuse bars another has just discarded.

Alpaca can report a split late. Each search overlaps the previous one, and we remember handled split IDs so that repeated reports do not trigger repeated downloads. A split counts as handled only after the old history has been cleared. The first download also checks for recent splits so that the next download can keep its freshly adjusted history.
