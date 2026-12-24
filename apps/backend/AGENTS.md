# Backend

## Memory Limit

Node limits the memory for normal objects, but it does not count the number lists that hold the bars. Almost all memory of the main app is bars, so a higher limit would not help, and the backend keeps Node's default.

Measured in the main app with a backtest of 100 symbols with 100,000 bars each:

| Memory         | Size   | Counts towards the limit |
| -------------- | ------ | ------------------------ |
| Bars           | 1.5 GB | No                       |
| Normal objects | 5 MB   | Yes                      |

The default limit was 2 GB on the test computer, so 5 MB is far below it. Each worker has its own limit of the same size, and the same backtest even ran with 256 MB for the main app and each worker.

This only holds as long as the main app does not keep many normal objects, for example one per bar. If that changes, measure again.
