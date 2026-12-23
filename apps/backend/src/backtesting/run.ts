import { randomUUID } from 'crypto';
import executionContext from '../execution-context';

export default class Run {
  public readonly id = randomUUID();
  public readonly signal: AbortSignal;

  constructor(
    public readonly isLive: boolean,
    private readonly abortController: AbortController,
  ) {
    this.signal = abortController.signal;
  }

  public stop(): void {
    this.abortController.abort();
  }

  public async waitForAll<T>(tasks: Promise<T>[]): Promise<T[]> {
    try {
      const results: T[] = await Promise.all(tasks);
      this.signal.throwIfAborted();
      return results;
    } catch (err) {
      const cancelled: boolean = executionContext.isCancellation(err);
      this.stop();
      const results = await Promise.allSettled(tasks);
      if (!cancelled) throw err;

      for (const result of results) {
        if (result.status === 'rejected' && !executionContext.isCancellation(result.reason)) throw result.reason;
      }

      throw this.signal.reason;
    }
  }
}
