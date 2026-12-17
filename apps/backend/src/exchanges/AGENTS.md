# Exchanges

## Alpaca Pages Below One Day

Alpaca builds stock bars shorter than one day from its minute bars at the time of the request, and one page of a response covers only about 10000 minute bars, whatever limit the request asks for. A page of hour bars therefore holds only about 170 to 260 bars, depending on how much the stock traded in that period. Downloading years of such bars for many stocks takes thousands of requests, so with the 200 requests per minute of Alpaca's free plan, a first download of many stocks waits for the rate limit several times.

Day bars and longer do not come from minute bars and arrive in full pages, as do all bars from Binance and KuCoin.

Alpaca does not document this; it was measured in December 2026.
