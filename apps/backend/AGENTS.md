# Backend

## Memory Limit

Node limits the memory for normal objects, separately for the main app and for each worker. It does not count the number lists that hold the bars. The backend therefore keeps Node's default limit, which was 2 GB on the test computer.

This only works because bars become number lists as soon as they arrive. When a first download still kept every bar as a normal object until its symbol was complete, 100 symbols with 100,000 bars each crashed the app.

Highest measured memory of normal objects:

| Step                                                  | Memory |
| ----------------------------------------------------- | ------ |
| First download of 100 symbols with 100,000 bars each  | 0.4 GB |
| First download of 300 symbols with 20,000 bars each   | 0.7 GB |
| Backtest of 100 stored symbols with 100,000 bars each | 0.3 GB |
| Conversion of a database that still has single bars   | 0.5 GB |
| One worker                                            | 0.1 GB |

If the main app ever has to keep many normal objects, for example one per bar, measure again.
