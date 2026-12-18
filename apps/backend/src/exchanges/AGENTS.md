# Exchanges

## Alpaca Pages Below One Day

Alpaca builds stock bars shorter than one day from its minute bars at the time of the request, and one page of a response covers only about 10000 minute bars, whatever limit the request asks for. A page of hour bars therefore holds only about 170 to 260 bars, depending on how much the stock traded in that period. Downloading years of such bars for many stocks takes thousands of requests, so with the 200 requests per minute of Alpaca's free plan, a first download of many stocks waits for the rate limit several times.

Day bars and longer do not come from minute bars and arrive in full pages, as do all bars from Binance and KuCoin.

Alpaca does not document this; it was measured in December 2026.

## Bars Still Change After They Close

Binance and KuCoin keep changing a bar for a few seconds after its close, and in that time different servers of the same exchange can answer with different versions of it. A bar downloaded right after its close can therefore still be missing trades. Since a stored bar is never downloaded again, the database only stores bars that closed at least 30 seconds before their download started. A download still returns the newer bars for the current run, and a later download stores them.

In measurements in December 2026, 1-minute bars changed for up to 10 seconds after their close. Alpaca was not measured.
