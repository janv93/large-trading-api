import { Bar, calcBarEndTime, Exchange, Timeframe } from '@shared';
import { FundingPayment } from '@interfaces';
import Base from '../base';
import database from '../data/database';

export default abstract class FuturesExchange extends Base {
  abstract readonly exchange: Exchange;

  public async getFundingRate(symbol: string, openTime: number, timeframe: Timeframe): Promise<number> {
    const lastTime: number = calcBarEndTime(openTime, timeframe, this.exchange) - 1;
    const fundingPayments: FundingPayment[] = await this.getFundingPayments(symbol, openTime, lastTime);
    return fundingPayments.reduce((fundingRate: number, fundingPayment: FundingPayment) => fundingRate + fundingPayment.rate, 0);
  }

  protected abstract fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]>;

  protected async addFundingRates(bars: Bar[]): Promise<void> {
    if (!bars.length) return;
    const symbol: string = bars[0].symbol;
    const startTime: number = bars[0].times.open;
    const lastTime: number = calcBarEndTime(bars.at(-1)!.times.open, bars[0].timeframe, this.exchange) - 1;
    this.assignFundingPayments(bars, await this.getFundingPayments(symbol, startTime, lastTime));
  }

  private async getFundingPayments(symbol: string, startTime: number, lastTime: number): Promise<FundingPayment[]> {
    const latestPaymentTimes: number[] = await database.readLatestFundingPaymentTimes(this.exchange, symbol, 2);
    const [latestPaymentTime = 0, previousPaymentTime = latestPaymentTime] = latestPaymentTimes;
    const expectedNextPaymentTime: number = latestPaymentTime + (latestPaymentTime - previousPaymentTime);

    if (expectedNextPaymentTime <= lastTime) {
      const newPayments: FundingPayment[] = await this.fetchFundingPayments(symbol, latestPaymentTime + 1, lastTime);
      await database.writeFundingPayments(this.exchange, symbol, newPayments);
    }

    return database.readFundingPayments(this.exchange, symbol, startTime, lastTime);
  }

  private assignFundingPayments(bars: Bar[], fundingPayments: FundingPayment[]): void {
    let paymentIndex = 0;

    bars.forEach((bar: Bar) => {
      const endTime: number = calcBarEndTime(bar.times.open, bar.timeframe, this.exchange);
      let fundingRate = 0;

      while (paymentIndex < fundingPayments.length && fundingPayments[paymentIndex].time < endTime) {
        fundingRate += fundingPayments[paymentIndex].rate;
        paymentIndex++;
      }

      bar.fundingRate = fundingRate;
    });
  }
}
