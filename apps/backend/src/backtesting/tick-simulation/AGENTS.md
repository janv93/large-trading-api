# Tick Simulation

## Intention

A completed bar tells its open, high, low and close, but not the way the price took between them. A backtest on completed bars therefore trades at the close even if the reason for the trade came much earlier, and it has to assume in which order a position reached its exit prices. With simulated ticks, every bar is run through tick by tick instead, exactly like in live. [Live Backtesting](../live/AGENTS.md) explains the rules behind ticks. The only thing added here is where the prices of the ticks come from.

This takes several times as long as a backtest on completed bars, so it is a choice and off by default.

What is only known once a bar is completed, such as its volume, stays hidden during its ticks, because a strategy would otherwise look into the future.

## Tick Patterns

Nobody can know the way of the price inside a completed bar, but it can be taken from real bars that looked alike. For every type of bar, there are up to 50 patterns from history that show how the price moved inside such a bar. A bar takes one of them, stretched to its own height.

The type of a bar is what can be seen on the chart:

- in which fifth of its height it opens
- in which fifth of its height it closes
- how tall it is compared with the 10 bars before: small, normal or one of 5 tall sizes
- whether the price fell, went sideways or rose during these 10 bars

With thirds instead of fifths, the bars of a type differed too much, and the results were less accurate. The price development before a bar made no measurable difference, but it is part of what makes up a bar pattern.

Tall bars need several sizes because they have no upper limit. With a single size, a bar 4 times as tall as usual mostly got the pattern of a much smaller one, and stretching it also stretched the jumps between its ticks. Strategies that enter when the price breaks out trade in exactly these bars, so they entered too late and left too far beyond their stop loss. The gain levels off at 5 tall sizes.

The tallest sizes are so rare that some types have hardly any real bars. Such a type also takes patterns of the next smaller size, but only a few, because filling it up completely did not make the results more accurate.

Coins are only traded at fixed price steps, so live never gets a price in between. A pattern stretched to the height of a bar can end up between them, so the ticks of coins are rounded to these steps. This matters most for bars that are only a few steps high. Their results came much closer to live, and they need fewer ticks. The steps are taken from the prices of the bar itself, because exchanges change them over time. Stocks are not rounded, because they are also traded between 2 cents, and live gets these prices as well.

The patterns are the same for all symbols, so nothing has to be downloaded or stored per symbol. Loading smaller bars instead would show more of the real way, but it means several times as much data for every backtest.

- The history has to show enough of the way inside a bar. Up to 30m, the patterns come from real trades, because even 1m bars would be too few. From 1h on, they come from smaller bars, at least 60 for each bar. Within such a small bar, the price is taken to move evenly from its open over its low and high to its close.
- Every timeframe has its own patterns, because the price moves back and forth less often within a minute than within an hour. Only 3M and 6M use those of 1M, because there is not enough history for them.
- They come from many cryptocurrencies and from 2 years, or 6 years for 3d and longer, so that no single market situation shapes every backtest.
- Up to 4h, only the most heavily traded cryptocurrencies are used. The price of the others jumps in bigger steps, which made the results for 1m clearly less accurate. For longer bars, these steps hardly matter, and more cryptocurrencies with a long history fill more of the rare types. Delisted ones are left out, because their price stands still at the end, which gives meaningless patterns.
- Stocks have no patterns of their own. During the main trading session, those of cryptocurrencies are nearly as accurate for stocks as for cryptocurrencies. Before and after it, there are so few trades that the price jumps, and the results up to 30m are much further off. Patterns of stocks from these hours would be closer, but they made cryptocurrencies much less accurate, so both could not share the same patterns.
- Bars in the history may start at any time, for example at 10:24 instead of 10:00. Otherwise rare types would have too few real bars.
- Each type has many patterns, because always the same one would make every bar equally calm or busy. They take turns evenly, so the result does not depend on luck.

The same bar always gets the same pattern, so results can be repeated.

The patterns ship with the app as a zipped file. Creating them means downloading about 6 GB, and the result is the same for everybody. The file is created by `node agent-scripts/tick-patterns/tick-patterns.mjs` and never edited by hand. It has to be created again whenever the types of bars change, because the script uses the same types as the app.

To see what the ticks look like, `node agent-scripts/tick-patterns/tick-images.mjs 1h 4h` draws an image for each of these timeframes, or for all of them if none is given, and saves it in `.github/images/ticks`. It shows a real bar of every type with its ticks. The script downloads the same history as the one that creates the patterns, and most of it is for the timeframes up to 30m.

## Choice of Ticks

Live gets one price per second. A pattern from trades therefore starts with the last price of every second, so that a backtest sees the same kind of prices as live. All of them would be far too slow, with hundreds of ticks per bar, so prices close to the one before are left out. Strategies still entered nearly as often as in live.

How close is too close depends on the average height of the bars before, because what strategies compare the price with, such as a stop loss or an average, is as far away as the price usually moves. The height of the bar itself is left out, because its ticks would otherwise already tell a strategy something about the future. New highs and lows of the bar are kept in finer steps, because strategies see these prices for the first time.

A price is also left out when it only goes back to where it was one tick earlier. When the smallest step a price can make is large compared with the bars, it flips between the same 2 prices all the time. A small bar would otherwise get dozens of ticks that show nothing new.

The ticks of a bar start at its open, touch its high and its low and end at its close, because the real price did the same.

## Accuracy

Measured in January 2027 with 20 strategies, some from the app and the others made to cover other kinds of entries and exits. Up to 30m, they were compared with the same strategies at the real price of every second, as in live, on 17 cryptocurrencies and 15 days each. The bars were made from these prices as well, because live can miss the real high or low of a bar between 2 seconds, and both sides have to see the same bars. For 1h and 4h, there were too few days with the price of every second, so the real prices come from 1m bars, on 6 cryptocurrencies that the patterns do not come from and 2 years each. The numbers show how far the average profit of a trade was off, in percent of the usual price change from one bar to the next:

| Timeframe | Completed bars | Simulated ticks | Ticks per bar | Prices per bar in live |
| --------- | -------------- | --------------- | ------------- | ---------------------- |
| 1m        | 14             | 4               | 11            | 29                     |
| 5m        | 10             | 4               | 20            | 143                    |
| 15m       | 10             | 5               | 26            | 429                    |
| 30m       | 15             | 6               | 29            | 858                    |
| 1h        | 9              | 7               | 31            |                        |
| 4h        | 14             | 8               | 35            |                        |

Ticks made from the real prices of each bar itself were off by 1 to 4. The rest comes from taking the way of the price from other bars.

Stocks were measured the same way. Up to 30m, they were off by 4 to 7 on 26 stocks during the main trading session, but by 16 to 20 with the hours before and after it. For 1h and 4h, they were off by 3 and 5 on 20 stocks, with these hours included.

These are averages over many trades, and a single trade can be off. The ticks are further apart than the prices in live, so strategies enter and exit a little later. Most results are therefore slightly too low, while strategies that buy falling prices come out slightly too high. Over all strategies together, the profit was between 2 and 4 too low.
