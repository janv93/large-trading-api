import { RateLimitBudgetReport } from '@interfaces';
import { AxiosResponse } from 'axios';
import { EventEmitter, once } from 'events';
import clock from '@clock';
import clientDisconnect from '../client-disconnect';
import { sleep } from '@utils';

export default class RateLimiter {
  private budgetReports: RateLimitBudgetReport[] = [];
  private runningWeight = 0;
  private waitingRequestCount = 0;
  private isWaitNotified = false;
  private readonly requestEvents = new EventEmitter().setMaxListeners(Infinity);

  public constructor(
    private readonly getBudgetReport: (response: AxiosResponse) => RateLimitBudgetReport | undefined,
    private readonly onWait: () => void,
  ) {}

  public async send(weight: number, request: () => Promise<AxiosResponse>): Promise<AxiosResponse> {
    if (this.canSend(weight) && this.waitingRequestCount === 0) this.isWaitNotified = false;

    while (!this.canSend(weight)) {
      this.waitingRequestCount++;

      try {
        if (this.isBudgetKnown()) {
          this.notifyWait();
          await this.waitForBudgetReset();
        } else {
          await this.waitForBudgetReport();
        }
      } finally {
        this.waitingRequestCount--;
      }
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
        return this.send(weight, request); // resend the refused request; send waits until the reported budget resets before sending it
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

  private async waitForBudgetReset(): Promise<void> {
    await sleep(this.getNextResetTime() - clock.now(), clientDisconnect.signal);
  }

  private async waitForBudgetReport(): Promise<void> {
    await once(this.requestEvents, 'finished', { signal: clientDisconnect.signal });
  }

  private canSend(weight: number): boolean {
    if (!this.isBudgetKnown()) return this.runningWeight === 0;

    const lowestRemainingWeight: number = Math.min(
      ...this.getCurrentBudgetReports().map((report: RateLimitBudgetReport) => report.remainingWeight),
    );
    return lowestRemainingWeight - this.runningWeight >= weight;
  }

  private isBudgetKnown(): boolean {
    return this.getCurrentBudgetReports().length > 0;
  }

  private getNextResetTime(): number {
    return Math.min(...this.getCurrentBudgetReports().map((report: RateLimitBudgetReport) => report.resetTime));
  }

  private getCurrentBudgetReports(): RateLimitBudgetReport[] {
    return this.budgetReports.filter((report: RateLimitBudgetReport) => report.resetTime > clock.now());
  }

  private addBudgetReport(budgetReport: RateLimitBudgetReport | undefined): void {
    if (budgetReport) this.budgetReports = [...this.getCurrentBudgetReports(), budgetReport];
  }
}
