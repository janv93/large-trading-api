# Live Backtesting

## Intention

Live trading must run the same strategy and backtester code as historical backtests, so trading decisions and accounting exist only once, and a strategy behaves live the way it does in a backtest.

## Where the Design Comes From

Strategies were written for backtests. A backtest calls a strategy once per completed bar, and the strategy sees that bar's full open, high, low and close. Live trading cannot wait for the bar to complete, so it calls the same strategy many times during the bar, each time with only the current price. It deliberately does not pass the bar's earlier highs and lows, because that would let a decision look into the past.

Everything specific to live follows from this mismatch between "once per completed bar" and "many times during a bar":

Carrying information forward is the starting point, because rebuilding it on each tick adds complexity and can discard findings that must survive, such as a trend line that already broke or a signal that was already emitted. Keeping those findings with the same bars also preserves the links between calculations and chart drawings.

Because findings stay on the bars they belong to, a tick can change bars far behind the current one, partly through objects that a strategy also keeps in its state. The worker therefore cannot know which bars a tick changed, so it compares every bar with what it last sent and sends the ones that differ. This costs time proportional to the number of bars on every tick, which is accepted because each ticker runs in its own worker.

Repeated ticks belong to the same bar, so indicator accumulators and bar counters must not treat each tick as an additional bar.

Positions are not reset between ticks, because an opened or closed position cannot be taken back: a position opened on one tick stays open, and a stop loss hit on one tick stays hit even if the price recovers. For the same reason, nothing runs again when the bar closes. Running the strategy again would produce signals that never acted on any position, and running the backtester again would open and close positions a second time and could stop out a position because of a price extreme from before it was opened.

Live results therefore differ from a backtest on the same period: a live bar contains only the prices that were actually observed, and decisions were made on them as they arrived.

Auto params is not part of live trading. It is a backtest tool that searches historical data for the parameters that performed best, so a live run always uses one fixed set of parameters.

The Example strategy is backtest only as well. It demonstrates the signal types at fixed bar positions near the start of the history, so it never trades live.
