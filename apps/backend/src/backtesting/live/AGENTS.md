# Live Backtesting

## Intention

Live trading must run the same strategy and backtester code as historical backtests, so trading decisions and accounting exist only once, and a strategy behaves live the way it does in a backtest.

## Where the Design Comes From

Strategies were written for backtests. A backtest calls a strategy once per completed bar, and the strategy sees that bar's full open, high, low and close. Live trading cannot wait for the bar to complete, so it calls the same strategy many times during the bar, each time with only the current price. It deliberately does not pass the bar's earlier highs and lows, because that would let a decision look into the past.

Everything specific to live follows from this mismatch between "once per completed bar" and "many times during a bar":

Carrying information forward is the starting point, because rebuilding it on each tick adds complexity and can discard findings that must survive, such as a trend line that already broke or a signal that was already emitted. Keeping those findings with the same bars also preserves the links between calculations and chart drawings.

Because findings stay on the bars they belong to, a tick can change bars far behind the current one. Comparing every bar with what was last sent would find those changes, but on every tick it would cost time proportional to the number of bars. The bars therefore report every change through a callback, and the worker notes the changed bars and sends only those. This only works if every change is written to the bars. An object that a strategy put on a bar in an earlier tick, such as a trend line, is therefore never changed in place, even if the strategy also keeps it in its state. A changed copy replaces it on the bar instead, because otherwise the chart would silently miss the change.

Exchanges limit requests per minute, so polling every ticker separately would exceed those limits once many tickers run. The main thread therefore fetches the prices of all tickers that share an exchange and data feed with one request and pushes each price to its worker. The main thread sends a worker the next price only after the worker has finished the previous one, so a price that arrives while the worker is busy is skipped rather than queued, because a queue would fall further behind the market whenever processing is slower than polling. A price that repeats the last price of the active bar is skipped, because running the strategy and backtester again on the same price changes nothing.

Markets pause, for example at night and on weekends, and during a pause the latest price still comes from a trade in an already completed bar. A price therefore belongs to the bar of its trade time rather than to the bar after the last one, and a price from a completed bar is ignored, so pauses stay empty instead of being filled with invented bars. The clock determines whether the active bar has ended, even if the latest trade still belongs to it. This requires a correct clock, because a clock that is off by a few seconds ignores the prices of those seconds at every bar boundary, which is why the backend takes its time from an internet time server at startup rather than from the system clock, whose accuracy depends on the computer's settings, and does not start when it cannot get that time.

Outside trading hours, polling costs requests and can only return the previous session's last trade. Live stocks use IEX, so polling follows [IEX trading sessions](../../exchanges/AGENTS.md). If an active bar ends during a pause in polling, the worker checks the clock when prices resume. Waiting until then is safe because completing the bar runs neither the strategy nor the backtester, and stocks pay no funding.

A whole bar can still pass without a processed price, for example while a worker processes its history. Such a bar exists at the exchange, and leaving it out would shift every calculation that counts bars. When a price arrives more than one bar after the newest bar of a worker, the worker therefore asks the main thread for the bars in between, which the main thread fetches from the exchange, and adds them as completed bars before the price. If fetching them fails, the worker skips the price instead of processing it, because processing it would start a bar after the gap and lose the missing bars for good; the next price asks for them again.

Repeated ticks belong to the same bar, so indicator accumulators and bar counters must not treat each tick as an additional bar.

Positions are not reset between ticks, because an entered or exited position cannot be taken back: a position entered on one tick stays active, and a stop loss hit on one tick stays hit even if the price recovers. For the same reason, nothing runs again when the bar completes. Running the strategy again would produce signals that never acted on any position, and running the backtester again would enter and exit positions a second time and could stop out a position because of a price extreme from before it was entered.

Live results therefore differ from a backtest on the same period: a live bar contains only the prices that were actually observed, and decisions were made on them as they arrived.

Funding is the one part of a bar that is not known while the bar runs, because an exchange publishes the rate of a payment only a few seconds after the payment (in one measurement in December 2026, Binance and KuCoin published within 2–4 seconds), and asking for it every second until then would cost several requests per ticker and payment. When a bar completes, the worker therefore asks the main thread for its funding, which comes from the same stored payments as in a backtest, and the backtester charges it in the next bar, as in a backtest. Positions exited during a bar must therefore still be known in the next bar. If getting the funding fails, the worker skips the price, because completing the bar without its funding would lose it for good; the next price asks again. A payment that an exchange publishes only after its bar completed is missed live.

Auto params is not part of live trading. It is a backtest tool that searches historical data for the parameters that performed best, so a live run always uses one fixed set of parameters.
