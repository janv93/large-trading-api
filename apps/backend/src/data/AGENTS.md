# Stored Bars

Bars are stored in blocks, each with consecutive bars of one ticker and one field per property:

- One document per bar makes reading slow, because the database and the backend handle every bar on its own.
- One document per ticker would be rewritten completely for every new bar and could grow beyond the size limit of a MongoDB document.
- With blocks, new bars only change one block or start others, and reading the newest bars only needs the newest blocks.

## Which Bars Are Missing

A backtest downloads only the bars that are not stored yet, so the app has to know what is missing at the start, at the end and in between. The bars alone cannot tell: a stock has no bars at night, on weekends or in minutes without a trade, which looks the same as bars that were never downloaded. Every block therefore remembers the time range that was downloaded for it, not only its bars. The range between two blocks was never downloaded, and inside a block nothing is missing.

A time range without any bars is stored as well, because it would otherwise be downloaded again on every run.

Blocks never overlap, so no bar can be stored twice.

Every run reads the time ranges of all blocks of a ticker, even if it needs only the newest bars. The database can answer this from an index without opening the blocks, so a long history does not slow down a small backtest.

Funding payments follow the same idea, but one time range per download is enough, because there are only a few payments per day.

## Older Databases

The original bars of an older database are deleted only after the converted bars were read back and matched them, so a failed conversion never loses bars.

Older versions always downloaded the funding payments of a symbol from its first one on. All payments up to the newest stored one are therefore known to be complete, but only in a database that has no time ranges yet. Later, a download that was interrupted could look the same, and the missing payments would never be noticed.

An older database is recognized by its old bars and not by missing indexes or missing bars, because those can also be missing in a current database, for example after somebody deleted its bars. Converting it again would mark its gaps as downloaded.
