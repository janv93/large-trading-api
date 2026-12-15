import clientDisconnect from './client-disconnect';
import logger from './logger';

export default class Base {
  public silent = false;
  private stepsDone = 0;
  private stepsTotal = 0;

  protected log(...args: any[]): void {
    logger.log(...args, this.constructor.name);
  }

  protected logWarn(...args: any[]): void {
    logger.logWarn(...args, this.constructor.name);
  }

  protected logErr(...args: any[]): void {
    if (!clientDisconnect.signal.aborted) logger.logErr(...args, this.constructor.name);
  }

  protected logProgress(percent: number): void {
    if (this.silent) return;
    logger.logProgress(percent, this.constructor.name);
  }

  /** every phase counts one step per bar it walks, so no phase needs a weight of its own */
  protected startProgress(totalSteps: number): void {
    this.stepsTotal = totalSteps;
    this.stepsDone = 0;
    this.logProgress(0);
  }

  protected addProgress(steps: number): void {
    if (!this.stepsTotal) return;
    this.stepsDone += steps;
    this.logProgress(Math.min(99, (this.stepsDone / this.stepsTotal) * 100)); // only endProgress may reach 100, which clears the bar
  }

  protected endProgress(): void {
    this.stepsTotal = 0;
    this.logProgress(100);
  }

  protected getErrorMessage(err: any): string {
    const data: any = err.response?.data;
    if (data) return data.msg ?? data.message ?? JSON.stringify(data);
    return err instanceof Error ? err.message : String(err);
  }
}
