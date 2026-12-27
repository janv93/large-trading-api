# Stored Bars

Bars are stored in blocks, each with a fixed number of consecutive bars of one ticker and one field per property:

- One document per bar makes reading slow, because the database and the backend handle every bar on its own.
- One document per ticker would be rewritten completely for every new bar and could grow beyond the size limit of a MongoDB document.
- With blocks, new bars only change the newest block or start another one, and reading the newest bars only needs the newest blocks.

This only works if every block except the newest is full and all bars are in order, so new bars always fill the newest block first, and bars that are already stored are not added again.

The original bars of an older database are deleted only after the converted bars were read back and matched them, so a failed conversion never loses bars.
