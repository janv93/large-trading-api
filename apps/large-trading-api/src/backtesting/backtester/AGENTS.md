# Backtester

## What a Bar Tells for Certain

A bar's open is certainly its first price and its close its last, but the order of its high and low is unknown. A position is therefore checked against its exit prices (stop loss, take profit, liquidation price) at 3 moments, so that only what the bar does not tell is assumed:

- At the open: a bar that opens beyond an exit price jumped over it and nothing was traded there, so the position closes at the open. The exception is the liquidation price: the position closes at it instead of at the open, because it must not lose more than its size.
- Within the bar: the market moved through an exit price that the bar reaches, so the position closes at that price. If it is unknown which of 2 exits came first, the larger loss is taken.
- At the close: a bar that closes beyond an exit price crossed it, so the position closes at that exit price. This happens when a trailing stop loss moved during the bar or the position opened in it.

After every bar, no open position therefore lies beyond an exit price. The check at the open relies on this: only then does opening beyond an exit price prove a jump.

## The Bar a Position Opens In

A backtest cannot know whether the bar a position opens in reached an exit price before or after the entry, so the position is checked only at the close, which certainly came after it. The accepted cost is an exit found 1 bar late, or missed if the price has come back by the close. Live checks every price after the entry and is not affected.
