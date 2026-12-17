import { AsyncLocalStorage } from 'async_hooks';
import { setImmediate } from 'timers/promises';

class ClientDisconnect extends AsyncLocalStorage<AbortSignal> {
  private lastYieldTime = 0;

  public get signal(): AbortSignal {
    return this.getStore() ?? new AbortController().signal;
  }

  public async throwIfDisconnected(): Promise<void> {
    this.signal.throwIfAborted();
    if (Date.now() - this.lastYieldTime < 50) return;
    this.lastYieldTime = Date.now();
    await setImmediate();
  }
}

export default new ClientDisconnect();
