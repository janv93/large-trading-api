import { Bar, calcBarEndTime, FundingPayment } from '@shared';
import Base from '../base';
import database from '../data/database';

export default abstract class FuturesExchange extends Base {
  protected abstract getFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]>;

  protected async addMissingFundingRates(bars: Bar[]): Promise<void> {
    const firstMissingIndex: number = bars.findIndex((bar: Bar) => bar.fundingRate === undefined);
    if (firstMissingIndex === -1) return;
    const lastMissingIndex: number = bars.findLastIndex((bar: Bar) => bar.fundingRate === undefined);
    const barsToFill: Bar[] = bars.slice(firstMissingIndex, lastMissingIndex + 1);

    try {
      await this.addFundingRates(barsToFill);
      await database.updateFundingRates(barsToFill);
    } catch (err) {
      this.handleError(err, bars[0].symbol);
    }
  }

  protected async addFundingRates(bars: Bar[]): Promise<void> {
    const endTime: number = calcBarEndTime(bars.at(-1)!.times.open, bars[0].timeframe);
    this.assignFundingPayments(bars, await this.getFundingPayments(bars[0].symbol, bars[0].times.open, endTime));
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
