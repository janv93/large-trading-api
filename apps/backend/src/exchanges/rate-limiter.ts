import { RateLimitBudgetReport } from '@interfaces';
import { AxiosResponse } from 'axios';
import { EventEmitter, once } from 'events';
import executionContext from '../execution-context';
import { clock, sleep } from '@utils';

export default class RateLimiter {
  private budgetReports: RateLimitBudgetReport[] = [];
  private runningWeight = 0;
  private waitingRequestCount = 0;
  private isWaitNotified = false;
  private readonly requestEvents = new EventEmitter().setMaxListeners(Infinity);
  private readonly MAX_PARALLEL_REQUESTS = 50;
  private freeSlotCount: number = this.MAX_PARALLEL_REQUESTS;
  private readonly slotQueue: (() => void)[] = [];

  public constructor(
    private readonly getBudgetReport: (response: AxiosResponse) => RateLimitBudgetReport | undefined,
    private readonly onWait: () => void,
  ) {}

  public async send(weight: number, request: () => Promise<AxiosResponse>): Promise<AxiosResponse> {
    await this.takeSlot();

    try {
      executionContext.signal.throwIfAborted();
      return await this.sendWithinBudget(weight, request);
    } finally {
      this.releaseSlot();
    }
  }

  private async takeSlot(): Promise<void> {
    if (this.freeSlotCount > 0) {
      this.freeSlotCount--;
    } else {
      await new Promise<void>((resolve) => this.slotQueue.push(resolve));
    }
  }

  private releaseSlot(): void {
    const startNextRequest: (() => void) | undefined = this.slotQueue.shift();

    if (startNextRequest) {
      startNextRequest();
    } else {
      this.freeSlotCount++;
    }
  }

  private async sendWithinBudget(weight: number, request: () => Promise<AxiosResponse>): Promise<AxiosResponse> {
    let budget: RateLimitBudgetReport | undefined = this.getCurrentBudget();
    if (this.canSend(weight, budget) && this.waitingRequestCount === 0) this.isWaitNotified = false;

    while (!this.canSend(weight, budget)) {
      this.waitingRequestCount++;

      try {
        if (budget && budget.remainingWeight < weight) {
          this.notifyWait();
          await this.waitForBudgetReset(budget.resetTime);
        } else {
          await this.waitForFinishedRequest();
        }
      } finally {
        this.waitingRequestCount--;
      }

      budget = this.getCurrentBudget();
    }

    this.runningWeight += weight;

    try {
      const response: AxiosResponse = await request();
      this.addBudgetReport(this.getBudgetReport(response));
      return response;
    } catch (err: any) {
      const budgetReport: RateLimitBudgetReport | undefined = err.response && this.getBudgetReport(err.response);
      const isBudgetUsedUp: boolean = budgetReport !== undefined && budgetReport.remainingWeight < weight;
      this.addBudgetReport(budgetReport);

      if (err.response?.status === 429 && isBudgetUsedUp) {
        return this.sendWithinBudget(weight, request); // resend the refused request; sendWithinBudget waits until the reported budget resets before sending it
      } else {
        throw err;
      }
    } finally {
      this.runningWeight -= weight;
      this.requestEvents.emit('finished');
    }
  }

  private notifyWait(): void {
    if (!this.isWaitNotified) this.onWait();
    this.isWaitNotified = true;
  }

  private async waitForBudgetReset(resetTime: number): Promise<void> {
    await sleep(resetTime - clock.now(), executionContext.signal);
  }

  private async waitForFinishedRequest(): Promise<void> {
    await once(this.requestEvents, 'finished', { signal: executionContext.signal });
  }

  private canSend(weight: number, budget: RateLimitBudgetReport | undefined): boolean {
    if (!budget) return this.runningWeight === 0;
    return budget.remainingWeight - this.runningWeight >= weight;
  }

  private getCurrentBudget(): RateLimitBudgetReport | undefined {
    const budgetReports: RateLimitBudgetReport[] = this.getCurrentBudgetReports();
    if (!budgetReports.length) return undefined;

    return {
      remainingWeight: Math.min(...budgetReports.map((report: RateLimitBudgetReport) => report.remainingWeight)),
      resetTime: Math.min(...budgetReports.map((report: RateLimitBudgetReport) => report.resetTime)),
    };
  }

  private getCurrentBudgetReports(): RateLimitBudgetReport[] {
    return this.budgetReports.filter((report: RateLimitBudgetReport) => report.resetTime > clock.now());
  }

  private addBudgetReport(budgetReport: RateLimitBudgetReport | undefined): void {
    if (budgetReport) this.budgetReports = [...this.getCurrentBudgetReports(), budgetReport];
  }
}
