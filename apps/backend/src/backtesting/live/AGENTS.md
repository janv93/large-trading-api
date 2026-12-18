# Live Backtesting

## Intention

Live trading must run the same strategy and backtester code as historical backtests, so trading decisions and accounting exist only once, and a strategy behaves live the way it does in a backtest.

## Where the Design Comes From

Strategies were written for backtests. A backtest calls a strategy once per completed bar, and the strategy sees that bar's full open, high, low and close. Live trading cannot wait for the bar to complete, so it calls the same strategy many times during the bar, each time with only the current price. It deliberately does not pass the bar's earlier highs and lows, because that would let a decision look into the past.

Everything specific to live follows from this mismatch between "once per completed bar" and "many times during a bar":

Carrying information forward is the starting point, because rebuilding it on each tick adds complexity and can discard findings that must survive, such as a trend line that already broke or a signal that was already emitted. Keeping those findings with the same bars also preserves the links between calculations and chart drawings.

Because findings stay on the bars they belong to, a tick can change bars far behind the current one, partly through objects that a strategy also keeps in its state. The worker therefore cannot know which bars a tick changed, so it compares every bar with what it last sent and sends the ones that differ. This costs time proportional to the number of bars on every tick, which is accepted because each ticker runs in its own worker.

Exchanges limit requests per minute, so polling every ticker separately would exceed those limits once many tickers run. The main thread therefore fetches the prices of all tickers that share an exchange and data feed with one request and pushes each price to its worker. The main thread sends a worker the next price only after the worker has finished the previous one, so a price that arrives while the worker is busy is skipped rather than queued, because a queue would fall further behind the market whenever processing is slower than polling. A price that repeats the last price of the active bar is skipped, because running the strategy and backtester again on the same price changes nothing.
Markets pause, for example at night and on weekends, and during a pause the latest price still comes from a trade in an already completed bar. A price therefore belongs to the bar of its trade time rather than to the bar after the last one, and a price from a completed bar is ignored, so pauses stay empty instead of being filled with invented bars. Bars still complete by the clock, so the last bar before a pause completes on time instead of waiting for the next trade. This requires a correct clock, because a clock that is off by a few seconds ignores the prices of those seconds at every bar boundary, which is why the backend takes its time from an internet time server at startup rather than from the system clock, whose accuracy depends on the computer's settings, and does not start when it cannot get that time.

Stock markets close overnight and on weekends and holidays, and during that time a price request only returns the same last trade again while still counting against the request limit. Stock prices are therefore requested only during the trading sessions in Alpaca's calendar, which include the trading before and after regular hours, and only during IEX's shorter hours when the prices come from IEX alone. A stock bar that is still active when a session ends is then completed by the first price of the next session instead of by the clock, which changes nothing, because completing a bar runs neither the strategy nor the backtester, and stocks pay no funding.

A whole bar can still pass without a processed price, for example while a worker processes its history or while a backtest blocks the backend. Such a bar exists at the exchange, and leaving it out would shift every calculation that counts bars. When a price arrives more than one bar after the newest bar of a worker, the worker therefore asks the main thread for the bars in between, which the main thread fetches from the exchange, and adds them as completed bars before the price. If fetching them fails, the worker skips the price instead of processing it, because processing it would start a bar after the gap and lose the missing bars for good; the next price asks for them again.

Repeated ticks belong to the same bar, so indicator accumulators and bar counters must not treat each tick as an additional bar.

Positions are not reset between ticks, because an entered or exited position cannot be taken back: a position entered on one tick stays active, and a stop loss hit on one tick stays hit even if the price recovers. For the same reason, nothing runs again when the bar completes. Running the strategy again would produce signals that never acted on any position, and running the backtester again would enter and exit positions a second time and could stop out a position because of a price extreme from before it was entered.

Live results therefore differ from a backtest on the same period: a live bar contains only the prices that were actually observed, and decisions were made on them as they arrived.

Funding is the one part of a bar that is not known while the bar runs, because an exchange publishes the rate of a payment only a few seconds after the payment (in one measurement in December 2026, Binance and KuCoin published within 2–4 seconds), and asking for it every second until then would cost several requests per ticker and payment. When a bar completes, the worker therefore asks the main thread for its funding, which comes from the same stored payments as in a backtest, and the backtester charges it in the next bar, as in a backtest. Positions exited during a bar must therefore still be known in the next bar. If getting the funding fails, the worker skips the price, because completing the bar without its funding would lose it for good; the next price asks again. A payment that an exchange publishes only after its bar completed is missed live.

Auto params is not part of live trading. It is a backtest tool that searches historical data for the parameters that performed best, so a live run always uses one fixed set of parameters.

The Example strategy is backtest only as well. It demonstrates the signal types at fixed bar positions near the start of the history, so it never trades live.
