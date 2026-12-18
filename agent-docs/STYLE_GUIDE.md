# Style Guide

- When adding to this guide, illustrate rules with minimal generic pseudocode, not with concrete code from this project.
- Never define interfaces solely for tests.
- Never adapt production code to tests. Adapt tests to the intended production behavior, not production behavior to test implementation details.
  For example, avoid `run(now = clock())` added only so tests can pass a time; keep `run()` and mock `clock()` in the tests.
- A function whose return value no production code uses returns `void`.
- Never add fallbacks for values that cannot occur, such as a `default` case for an enum value no caller can pass.
- `libs/shared` holds only declarations that both the backend and the frontend use, or that shared code itself uses. Put declarations only the backend uses in `apps/backend/src/interfaces/<use-case>.interfaces.ts` and prefix feature-specific ones with that feature's name, for example `FeatureState` rather than `State`. Put declarations only the frontend uses in `apps/frontend/src/app/interfaces.ts`.
- Never introduce circular dependencies.
- Group enums first, after imports. Define interfaces before the supporting interfaces they reference in the same file.
- Prefer `interface` over `type`: `interface Point { x: number; y: number }`, not `type Point = { x: number; y: number }`. Use `type` only when an interface would make it complicated, for example `type Scores = Record<string, number>` instead of an interface with an index signature.
- Use `any` when typing interchangeable instances would add unnecessary complexity.
- Use ordinary imports, not `import type` or inline `type` import modifiers.
- Import a module through its path alias whenever one exists, not through a relative path: `import helper from '@helper'`, not `import helper from '../../helper'`.
- Never use an indexed access type when an equivalent named type or interface already exists. Use the named declaration directly, for example `Price` instead of `Item['price']` when `price` is declared as `Price`.
- Never use specific string values as types. Use `string` and check specific values at runtime.
- In TypeScript string literals, always use single quotes (`'`), never double quotes (`"`).
- Separate every statement whose `{}` braces span several lines, such as an `if`, a `for` or a call with a callback, from any adjacent single-line statement at the same indentation level with an empty line, both before and after it:

  ```typescript
  const item = getItem();

  if (item) {
    process(item);
  }

  return item;
  ```

- Use clear, concise variable names; avoid unclear abbreviations such as `ctor` for `constructor`.
- Never name a value by a qualifier alone; include the noun it qualifies: `oldestUser` or `remainingSeats`, not `oldest` or `remaining`.
- Every name contains what the value is: `const closeTimer = new Timer()`, not `const closing = new Timer()`.
- Do not introduce new terminology in names unless it describes a genuinely new concept. For example, name an upper limit `upperLimit`, not a metaphor such as `ceilingGuard`.
- Never use the same word for 2 different things; give each its own word. For example, `close` is a bar's close price, so leaving a position is `exit`: `exitPosition`, not `closePosition`.
- Name every function that returns a value after what it returns, for example `getTotal` or `createUser`, and booleans in a form such as `isDone` or `hasItems`.
- Give every function a single responsibility and name it after that responsibility. Extract additional behavior into its own function rather than widening the name: `waitForFreeSlot()` and `saveItem()`, not `waitAndSaveItem()`.
- Name a method that reads from the database `read…` and one that changes it `write…`, `update…` or `delete…`. Name a method that sends a REST request to read data `fetch…` and one that sends a REST request to change data `send…`.
- A function passed to this project's own code declares every parameter it receives, even one it does not use. The name of an unused parameter starts with an underscore: `(_response) => getCount()`, not `() => getCount()`.
- Never store a helper value used in only one place, such as a fixed array to iterate over, as a class field. Write it inline where it is used. A setting meant to be tuned, such as a factor or a threshold, stays a named class field even when it is used only once.
- Never write code comments unless the user asks for them. Make the code explain itself through structure and names instead. Treat existing comments as requested by the user; this rule is no reason to remove them.
- Never copy a field or property into a local variable only to drop its `this.` or object prefix; use `this.value` rather than `const value = this.value`. Naming an expression to state its meaning, such as `const oldestPending = this.queue[0]`, is fine.
- Use an early `return` or `continue` only to save nesting for code that follows it. When the guarded code is already the last thing in its function or loop body, write a plain `if` with the positive condition instead.

  ```typescript
  // Avoid
  function update(): void {
    if (!isReady) return;
    start();
  }

  // Prefer
  function update(): void {
    if (isReady) start();
  }
  ```

- In the callback of an array method such as `forEach` or `reduce`, do not skip elements with an early `return` when the array can be filtered instead. Filter it and call the method on the result. This does not apply to `for` loops.

  ```typescript
  // Avoid
  items.forEach((item) => {
    if (item.isDone) return;
    process(item);
  });

  // Prefer
  items.filter((item) => !item.isDone).forEach((item) => process(item));
  ```

- Write an `if` without braces only when it has no `else`. Once there is an `else`, put every branch in braces.

  ```typescript
  // Avoid
  if (isReady) start();
  else wait();

  // Prefer
  if (isReady) {
    start();
  } else {
    wait();
  }
  ```

- Do not repeat yourself (DRY): keep every piece of information and every piece of logic in exactly one place. Extract logic that is needed in several places into one function.
- Write scalable code: structure it so that it still works well when the codebase grows.

- Structure code clearly and reasonably from first principles. Do not preserve complexity or technical debt merely because it already exists; retain it only when intentional, and document what is retained and why in the relevant feature's `AGENTS.md`.
