import { AsyncLocalStorage } from 'async_hooks';

/** Lets code anywhere check whether its request was stopped, so it can stop too. */
class ExecutionContext extends AsyncLocalStorage<AbortSignal> {
  public get signal(): AbortSignal {
    return this.getStore() ?? new AbortController().signal;
  }

  public isCancellation(err: any, signal: AbortSignal = this.signal): boolean {
    return signal.aborted && (err === signal.reason || err?.name === 'AbortError' || err?.name === 'CanceledError');
  }
}

export default new ExecutionContext();
