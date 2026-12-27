# Bars

## Intention

A backtest passes many thousands of bars from the database through its calculations to the chart. With one object per bar, every one of these steps has to create, copy or convert each object on its own, which takes a large part of the time of a run. All bars of a ticker are therefore one object with one list per property, because a list of numbers can be copied, stored and sent in one piece.

## Only Past Bars Can Be Read

A backtest has all bars from the start, so a strategy could read bars that lie in its future, and its result would be worthless. The bars therefore know which bar is the current one, and reading anything after it is an error. Going to the next bar only moves the current one forward.

Reading a value that is missing is also an error. A list of numbers cannot hold "nothing", only a number that is not a number, which would spread silently through all later calculations. Code that expects missing values, for example before an indicator has enough bars, has to ask first whether the value is there.
