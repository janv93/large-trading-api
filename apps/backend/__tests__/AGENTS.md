# Tests

Tests are generally the responsibility of the agent. The agent writes and refactors them and checks that they are correct. It must ensure that they cover the behavior correctly and are subtle enough to cover the important branches. If the agent doubts that an existing test is correct, it must investigate and fix the test, or tell the user if the intended behavior is unclear.

## Location

- All test files must go in this folder, never next to the production code. Put each one in the same subfolder that the code it tests has in `src`.

## Rules

- Never define interfaces solely for tests.
- Never adapt production code to tests. Adapt tests to the intended production behavior, not production behavior to test implementation details.
  For example, avoid `run(now = clock())` added only so tests can pass a time; keep `run()` and mock `clock()` in the tests.
