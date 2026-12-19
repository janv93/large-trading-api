import { AsyncLocalStorage } from 'async_hooks';

class ClientDisconnect extends AsyncLocalStorage<AbortSignal> {
  public get signal(): AbortSignal {
    return this.getStore() ?? new AbortController().signal;
  }
}

export default new ClientDisconnect();
