import { AsyncLocalStorage } from 'async_hooks';
import { setImmediate } from 'timers/promises';
import clock from '@clock';

class ClientDisconnect extends AsyncLocalStorage<AbortSignal> {
  private lastYieldTime = 0;

  public get signal(): AbortSignal {
    return this.getStore() ?? new AbortController().signal;
  }

  public async throwIfDisconnected(): Promise<void> {
    this.signal.throwIfAborted();
    if (clock.now() - this.lastYieldTime < 50) return;
    this.lastYieldTime = clock.now();
    await setImmediate();
  }
}

export default new ClientDisconnect();
