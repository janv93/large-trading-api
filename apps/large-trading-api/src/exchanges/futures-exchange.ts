import { Bar, calcBarEndTime, Exchange, FundingPayment } from '@shared';
import Base from '../base';
import database from '../data/database';

export default abstract class FuturesExchange extends Base {
  abstract readonly exchange: Exchange;

  protected abstract fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]>;

  protected async addFundingRates(bars: Bar[]): Promise<void> {
    if (!bars.length) return;
    const symbol: string = bars[0].symbol;
    const startTime: number = bars[0].times.open;
    const lastTime: number = calcBarEndTime(bars.at(-1)!.times.open, bars[0].timeframe) - 1;
    await this.storeNewFundingPayments(symbol, lastTime);
    this.assignFundingPayments(bars, await database.getFundingPayments(this.exchange, symbol, startTime, lastTime));
  }

  private async storeNewFundingPayments(symbol: string, lastTime: number): Promise<void> {
    const latestPaymentTimes: number[] = await database.getLatestFundingPaymentTimes(this.exchange, symbol, 2);
    const [latestPaymentTime = 0, previousPaymentTime = latestPaymentTime] = latestPaymentTimes;
    const expectedNextPaymentTime: number = latestPaymentTime + (latestPaymentTime - previousPaymentTime);

    if (expectedNextPaymentTime <= lastTime) {
      const newPayments: FundingPayment[] = await this.fetchFundingPayments(symbol, latestPaymentTime + 1, lastTime);
      await database.writeFundingPayments(this.exchange, symbol, newPayments);
    }
  }

  private assignFundingPayments(bars: Bar[], fundingPayments: FundingPayment[]): void {
    let paymentIndex = 0;

    bars.forEach((bar: Bar) => {
      const endTime: number = calcBarEndTime(bar.times.open, bar.timeframe);
      let fundingRate = 0;

      while (paymentIndex < fundingPayments.length && fundingPayments[paymentIndex].time < endTime) {
        fundingRate += fundingPayments[paymentIndex].rate;
        paymentIndex++;
      }

      bar.fundingRate = fundingRate;
    });
  }
}
