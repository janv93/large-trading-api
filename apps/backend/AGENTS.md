# Backend

## Memory Limit

The backend uses Node's default memory limit on purpose. The limit applies to the main app and to each worker separately, and it only counts normal objects, not the number lists that hold the bars (see [libs/shared/AGENTS.md](../../libs/shared/AGENTS.md)). A higher limit would therefore not make room for more bars. It would only let Node use more memory than a small computer has, for example a Raspberry Pi, before it reports an error.

Measured on December 24 2026 with simulated exchange data:

- A backtest of 100 symbols with 100,000 bars each needed 1.8 GB of RAM, about 1.5 GB of it for the bars. The normal objects of the main app were only 5 MB, and the backtest also ran with a limit of 256 MB.
- Converting an old database with 100,000 bars per symbol also ran with a limit of 256 MB.
- Downloading and backtesting 20 symbols with 69,000 bars each and running 20 symbols live worked with the default limit, which was 2 GB on that computer.

This relies on the expectation that the normal objects of the main app do not grow substantially. If a change makes the main app keep many of them, for example one object per bar, measure again before raising the limit.
