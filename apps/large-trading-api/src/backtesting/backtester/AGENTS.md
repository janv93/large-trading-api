# Backtester

## The Bar a Position Opens In

This only concerns backtests. A bar in a backtest gives its open, high, low and close, but not their order, so it is in general unknown whether the bar reached a position's stop loss or take profit before or after the position opened in it.

A position's stop loss, take profit and liquidation are therefore checked only from the next bar on. The accepted cost is that an exit the position would have reached in the bar it opened in is found one bar late, or missed if the price has recovered by then.

Live trading is not affected, because it checks a position against every price after its entry.
