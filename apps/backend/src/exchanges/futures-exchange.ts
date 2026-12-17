import { Bar, Exchange, Timeframe } from '@shared';
import { FundingPayment } from '@interfaces';
import Base from '../base';
import database from '../data/database';
import { calcBarCloseTime } from '@utils';

export default abstract class FuturesExchange extends Base {
  abstract readonly exchange: Exchange;

  private fundingFetchedUntilTimes: Map<string, number> = new Map();

  public async getFundingRate(symbol: string, openTime: number, timeframe: Timeframe): Promise<number> {
    const lastTime: number = calcBarCloseTime(openTime, timeframe, this.exchange) - 1;
    const fundingPayments: FundingPayment[] = await this.getFundingPayments(symbol, openTime, lastTime);
    return fundingPayments.reduce((fundingRate: number, fundingPayment: FundingPayment) => fundingRate + fundingPayment.rate, 0);
  }

  protected abstract fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]>;

  protected async addFundingRates(bars: Bar[]): Promise<void> {
    if (!bars.length) return;
    const symbol: string = bars[0].symbol;
    const startTime: number = bars[0].times.open;
    const lastTime: number = calcBarCloseTime(bars.at(-1)!.times.open, bars[0].timeframe, this.exchange) - 1;
    this.assignFundingPayments(bars, await this.getFundingPayments(symbol, startTime, lastTime));
  }

  private async getFundingPayments(symbol: string, startTime: number, lastTime: number): Promise<FundingPayment[]> {
    const latestPaymentTime: number = (await database.readLatestFundingPaymentTime(this.exchange, symbol)) ?? 0;
    const fetchedUntilTime: number = this.fundingFetchedUntilTimes.get(symbol) ?? latestPaymentTime;
    const hourMs: number = 60 * 60 * 1000;
    const nextPossiblePaymentTime: number = (Math.floor(fetchedUntilTime / hourMs) + 1) * hourMs;

    if (nextPossiblePaymentTime <= lastTime) {
      const newPayments: FundingPayment[] = await this.fetchFundingPayments(symbol, latestPaymentTime + 1, lastTime);
      await database.writeFundingPayments(this.exchange, symbol, newPayments);
      this.fundingFetchedUntilTimes.set(symbol, lastTime);
    }

    return database.readFundingPayments(this.exchange, symbol, startTime, lastTime);
  }

  private assignFundingPayments(bars: Bar[], fundingPayments: FundingPayment[]): void {
    let paymentIndex = 0;

    bars.forEach((bar: Bar) => {
      const closeTime: number = calcBarCloseTime(bar.times.open, bar.timeframe, this.exchange);
      let fundingRate = 0;

      while (paymentIndex < fundingPayments.length && fundingPayments[paymentIndex].time < closeTime) {
        fundingRate += fundingPayments[paymentIndex].rate;
        paymentIndex++;
      }

      bar.fundingRate = fundingRate;
    });
  }
}
