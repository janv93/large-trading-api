# Repository Rules

- The app is completely free and will always stay free. Never use or plan for anything paid, such as a paid API plan, service or library. Every feature has to work with free plans only, for example Alpaca's free plan.
- The app evaluates trading strategies, not accounts, and will never have a starting capital, account balance or portfolio. Each trade puts in its size in dollars, and the profit is what all trades together gained or lost, in dollars. A starting capital only matters when trades are sized as a share of an account and gains are reinvested, which the app does not do, so results are never expressed as a return on capital.
- Every symbol is expected to work. A symbol that cannot be loaded, for example because its download fails or it has no bars, stops the whole backtest or live run with an error that names the symbol, so the cause can be inspected. It is never skipped to let the other symbols run.
- As of now, the backend is not meant to be used by multiple clients at the same time.
- In the backend, read the current time only through the clock from `@clock`, never through `Date.now()` or `new Date()`. The clock takes its time from an internet time server at startup, so it stays correct even when the computer's clock is off, which live mode depends on (see [apps/backend/src/backtesting/live/AGENTS.md](apps/backend/src/backtesting/live/AGENTS.md)).
- Write the complete answer to the user as the very last message, after every tool call, including the call that marks the task as complete. The chat only shows text written after the last tool call, so anything written earlier is never seen.
- Always clarify a change with the user before making it, unless it is clear that the user wants it implemented and a double check seems unnecessary.
- Always read and follow [agent-docs/STYLE_GUIDE.md](agent-docs/STYLE_GUIDE.md) before writing or modifying code.
- For info on costs, see [agent-docs/TRADING_COSTS.md](agent-docs/TRADING_COSTS.md).
- Scripts meant for agents live in `agent-scripts`. To renew the README screenshots in `.github/screenshots`, run `node agent-scripts/screenshots/screenshots.mjs`.
- Use Markdown-first only for novel features needing brainstorming: develop the idea in the feature's `AGENTS.md` before implementation. Routine changes do not require documentation edits.
- Use `AGENTS.md` only for durable structure, design ideas and rationale, constraints, rules, and style. Keep it concise and begin from the intention or core idea, then derive the architecture and design constraints from those first principles.
- Write documentation in plain, human-readable language. Do not compress ideas into cryptic wording merely to make the text shorter.
- Never explain exact code behavior or implementation details in `AGENTS.md`, because that information can drift from the implementation. Prefer self-explanatory code.
- Do not repeat information within documentation or across memory files. Keep each fact and rationale once in its most relevant location, and reference that location when needed elsewhere.
- Write facts into `AGENTS.md` and other memory Markdown files only when they are verified with complete confidence. Be critical and do not infer or invent design rationale; if it is unclear why something works a certain way, ask the user until the reasoning is understood before documenting it.
