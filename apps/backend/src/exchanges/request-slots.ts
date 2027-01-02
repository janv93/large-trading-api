import executionContext from '../execution-context';

export default class RequestSlots {
  private readonly waitingRequests: (() => void)[] = [];

  public constructor(private freeSlotCount: number) {}

  public async run<T>(request: () => Promise<T>): Promise<T> {
    await this.takeSlot();

    try {
      executionContext.signal.throwIfAborted();
      return await request();
    } finally {
      this.releaseSlot();
    }
  }

  private async takeSlot(): Promise<void> {
    if (this.freeSlotCount > 0) {
      this.freeSlotCount--;
    } else {
      await new Promise<void>((resolve) => this.waitingRequests.push(resolve));
    }
  }

  private releaseSlot(): void {
    const startNextRequest: (() => void) | undefined = this.waitingRequests.shift();

    if (startNextRequest) {
      startNextRequest();
    } else {
      this.freeSlotCount++;
    }
  }
}
