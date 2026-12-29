# Style Guide

## Design Principles

- Most important rule: code must generally fit the rest of the project, especially the code in its nearest scope, such as the same function, file or folder. It should not add complexity, and it should avoid nesting. Code must be readable to any developers, not only seniors.
- Structure code clearly and reasonably from first principles. Do not preserve complexity or technical debt merely because it already exists; retain it only when intentional, and document what is retained and why in the relevant feature's `AGENTS.md`.
- Do not repeat yourself (DRY): keep every piece of information and every piece of logic in exactly one place. Extract logic that is needed in several places into one function.
- Write scalable code: structure it so that it still works well when the codebase grows.
- Prefer composition over inheritance when inheritance would add complexity. A base class holds only what all its subclasses need. Avoid adding a class in between for behavior that only some of them need. Give that behavior its own class that calls them instead. Each of them then stays simple, and callers do not need to know which of them has the behavior.

  ```typescript
  // Avoid: every caller has to know which exchanges have funding
  class FuturesExchange extends Exchange {
    addFunding(bars: Bars): void {}
  }

  class ExchangeA extends FuturesExchange {}
  class ExchangeB extends Exchange {}

  if (exchange instanceof FuturesExchange) exchange.addFunding(bars);

  // Prefer: only FundingHistory knows which exchanges have funding
  class ExchangeA extends Exchange {}
  class ExchangeB extends Exchange {}

  class FundingHistory {
    addFunding(bars: Bars): void {}
  }

  fundingHistory.addFunding(bars);
  ```

## Module Boundaries and Imports

- `libs/shared` holds only declarations that both the backend and the frontend use, or that shared code itself uses. Put declarations only the backend uses in `apps/backend/src/interfaces/<use-case>.interfaces.ts` and prefix feature-specific ones with that feature's name, for example `FeatureState` rather than `State`. Put declarations only the frontend uses in `apps/frontend/src/app/interfaces.ts`.
- Never introduce circular dependencies.
- Import a module through its path alias whenever one exists, not through a relative path: `import helper from '@helper'`, not `import helper from '../../helper'`.
- Use ordinary imports, not `import type` or inline `type` import modifiers.

## Types and Interfaces

- Group enums first, after imports. Define interfaces before the supporting interfaces they reference in the same file.
- Prefer `interface` over `type`: `interface Point { x: number; y: number }`, not `type Point = { x: number; y: number }`. Use `type` only when an interface would make it complicated, for example `type Scores = Record<string, number>` instead of an interface with an index signature.
- Never use an indexed access type when an equivalent named type or interface already exists. Use the named declaration directly, for example `Price` instead of `Item['price']` when `price` is declared as `Price`.
- For readability, avoid uncommon utility types such as `Pick`, `Omit` or `Exclude`, and use a plain type or a named interface instead: `interface Size { width: number; height: number }`, not `Pick<Box, 'width' | 'height'>`. Use one only when no plain type or interface would do as well. Common utility types such as `Record` or `Partial` are fine.
- Never use specific string values as types. Use `string` and check specific values at runtime.
- Use `any` when typing interchangeable instances would add unnecessary complexity.

## Naming

- Use existing terminology unless a new name describes a genuinely new concept. For example, call an upper limit `upperLimit` and avoid metaphors such as `ceilingGuard`.
- Give distinct concepts distinct names. Reserve `close` for a bar's closing price and use `exit` for leaving a position, as in `exitPosition`.

### Variable Naming

- Use clear, concise variable names; avoid unclear abbreviations such as `ctor` for `constructor`. A name needs no more detail than its scope requires: `URL` for the only URL in a function, not `KLINES_URL`, because the function name already says what the URL calls.
- Write every variable and parameter name in camelCase, even when it holds a class: `const widgetClass = module.default; new widgetClass()`, not `const WidgetClass = module.default`. Constants are the exception, see the next rule. Reserve PascalCase for declared classes, interfaces, types and enums.
- A constant is a value fixed by design, independent of runtime data. Declaring a variable with `const` does not make it a constant. Write constants in UPPER_SNAKE_CASE and make constant class fields `readonly`, as in `const MAX_RETRIES = 3` and `private readonly BASE_URL = 'https://example.com'`. A field the base class declares `abstract`, such as `defaultParams`, stays camelCase.
- Name the value itself, including the noun a qualifier describes. Prefer `oldestUser`, `remainingSeats` and `closeTimer` over `oldest`, `remaining` and `closing`.
- Short, conventional names are fine when their meaning is immediately clear. Use `a` and `b` for sorting or equality checks, `i` and `j` for simple loop indices, and `x` and `y` in formulas. A short callback such as `items.map((x) => x.price)` is fine too.
- Use descriptive names as the scope grows or when values have distinct roles, as in `prices.reduce((sum, price) => sum + price, 0)`.

### Function and Method Naming

- Give every function a single responsibility and name it after that responsibility. Extract additional behavior into its own function rather than widening the name: `waitForFreeSlot()` and `saveItem()`, not `waitAndSaveItem()`.
- Name every function that returns a value after what it returns, for example `getTotal` or `createUser`, and booleans in a form such as `isDone` or `hasItems`.
- Name a method that reads from the database `read…` and one that changes it `write…`, `update…` or `delete…`. Name a method that sends a REST request to read data `fetch…` and one that sends a REST request to change data `send…`. A `fetch…` method must call the URL itself. Name a method that only gets its data through another method `get…`: `getUsers()` calls `fetchUsers()`, which calls the URL.

## Parameters and Return Values

- A function passed to this project's own code declares every parameter it receives, even one it does not use. The name of an unused parameter starts with an underscore: `(_response) => getCount()`, not `() => getCount()`.
- Never bundle function parameters into an options object only so that call sites show their names: `draw(shape, true)`, not `draw(shape, { isFilled: true })`.
- When the frontend has a default for a value, the backend needs none, because the frontend always sends the value: `constructor(isSorted: boolean)`, not `constructor(isSorted = false)`.
- A function whose return value no production code uses returns `void`.

## Local Variables and Class Fields

- Never store a helper value used in only one place, such as a fixed array to iterate over, as a class field. Write it inline where it is used.
- Never copy a field or property into a local variable only to drop its `this.` or object prefix when the local would be used only once; use `this.value` rather than `const value = this.value` there. A local that shortens a field used in several places is fine, and so is naming an expression to state its meaning, such as `const oldestPending = this.queue[0]`. The rule does not cover destructuring several fields at once, such as `const { timeframe, symbols } = req.body`.

## Control Flow

- An inner function is allowed only if it is short, synchronous, does one simple task and is used in at least two places within the same enclosing function or method. For example, `isActive` can be reused in `items.filter(isActive)` and `archivedItems.filter(isActive)`.
- In the backend, use callbacks only for progress updates or when an API requires one.
- Never use `for await` or `yield` in the backend. Use a regular loop and await any step that must finish before the next item.

  ```typescript
  for (const item of items) {
    const result = await processItem(item);
    await writeResult(result);
  }
  ```

- Never add fallbacks for values that cannot occur, such as a `default` case for an enum value no caller can pass.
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

- For performance reasons, skip unwanted elements with an early `return` inside the callback of an array method such as `forEach` or `reduce` instead of filtering them out beforehand, when doing so preserves behavior.

  ```typescript
  // Avoid
  items
    .filter((item) => !item.isDone)
    .forEach((item) => {
      const result = process(item);
      save(result);
    });

  // Prefer
  items.forEach((item) => {
    if (item.isDone) return;
    const result = process(item);
    save(result);
  });
  ```

## Formatting and Comments

- In TypeScript string literals, always use single quotes (`'`), never double quotes (`"`).
- Never write code comments unless the user asks for them. Make the code explain itself through structure and names instead. Treat existing comments as requested by the user; this rule is no reason to remove them.
- Separate every statement whose `{}` braces span several lines, such as an `if`, a `for` or a call with a callback, from any adjacent single-line statement at the same indentation level with an empty line, both before and after it:

  ```typescript
  const item = getItem();

  if (item) {
    process(item);
  }

  return item;
  ```

## Updating This Guide

- When adding to this guide, illustrate rules with minimal generic pseudocode, not with concrete code from this project.
