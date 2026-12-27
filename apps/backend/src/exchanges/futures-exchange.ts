import { Bars, Timeframe } from '@shared';
import { FundingPayment } from '@interfaces';
import { MS_PER_HOUR } from '@constants';
import database from '../data/database';
import BaseExchange from './base-exchange';
import { calcBarCloseTime } from '@utils';

export default abstract class FuturesExchange extends BaseExchange {
  private fundingFetchedUntilTimes: Map<string, number> = new Map();

  public async getBarsFromStartUntilNow(symbol: string, startTime: number, timeframe: Timeframe): Promise<Bars> {
    const bars: Bars = await this.fetchBarsFromStartUntilNow(symbol, startTime, timeframe);
    await this.addFundingRates(bars, startTime);
    return bars;
  }

  public async getFundingRate(symbol: string, startTime: number, endTime: number): Promise<number> {
    const fundingPayments: FundingPayment[] = await this.getFundingPayments(symbol, startTime, endTime);
    return fundingPayments.reduce((fundingRate: number, fundingPayment: FundingPayment) => fundingRate + fundingPayment.rate, 0);
  }

  public async addFundingRates(bars: Bars, startTime?: number): Promise<void> {
    if (!bars.lengthAtIndex) return;
    const endTime: number = calcBarCloseTime(bars.openTimes.at(bars.index), bars.timeframe, this.exchange) - 1;
    this.assignFundingPayments(bars, await this.getFundingPayments(bars.symbol, startTime ?? bars.openTimes.at(0), endTime));
  }

  protected abstract fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]>;

  private async getFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]> {
    const latestPaymentTime: number = (await database.readLatestFundingPaymentTime(this.exchange, symbol)) ?? 0;
    const fetchedUntilTime: number = this.fundingFetchedUntilTimes.get(symbol) ?? latestPaymentTime;
    const nextPossiblePaymentTime: number = (Math.floor(fetchedUntilTime / MS_PER_HOUR) + 1) * MS_PER_HOUR;

    if (nextPossiblePaymentTime <= endTime) {
      const newPayments: FundingPayment[] = await this.fetchFundingPayments(symbol, latestPaymentTime + 1, endTime);
      await database.writeFundingPayments(this.exchange, symbol, newPayments);
      this.fundingFetchedUntilTimes.set(symbol, endTime);
    }

    return database.readFundingPayments(this.exchange, symbol, startTime, endTime);
  }

  private assignFundingPayments(bars: Bars, fundingPayments: FundingPayment[]): void {
    let paymentIndex = 0;

    for (let i = 0; i < bars.lengthAtIndex; i++) {
      const closeTime: number = calcBarCloseTime(bars.openTimes.at(i), bars.timeframe, this.exchange);
      let fundingRate = 0;

      while (paymentIndex < fundingPayments.length && fundingPayments[paymentIndex].time < closeTime) {
        fundingRate += fundingPayments[paymentIndex].rate;
        paymentIndex++;
      }

      bars.fundingRates.set(i, fundingRate);
    }
  }
}
