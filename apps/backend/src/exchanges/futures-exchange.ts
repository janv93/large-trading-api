import { Bar, Timeframe } from '@shared';
import { FundingPayment } from '@interfaces';
import clock from '@clock';
import { MS_PER_HOUR } from '@constants';
import database from '../data/database';
import BaseExchange from './base-exchange';
import { calcBarCloseTime } from '@utils';

export default abstract class FuturesExchange extends BaseExchange {
  private fundingFetchedUntilTimes: Map<string, number> = new Map();

  /**
   * initialize database with bars from predefined start date until now
   * allows to cache already requested bars and only request recent bars
   */
  public async initBarsDatabase(symbol: string, timeframe: Timeframe, fetchLatest?: boolean): Promise<Bar[]> {
    const storedBars: Bar[] = await database.readBars(symbol, timeframe, this.exchange);
    let bars: Bar[] = storedBars;

    if (fetchLatest || !storedBars.length || this.isBarOutdated(timeframe, storedBars.at(-1)!.times.open)) {
      const downloadStartTime: number = clock.now();
      const missingBars: Bar[] = await this.getMissingBars(symbol, timeframe, storedBars);
      await this.writeFinalBars(symbol, missingBars, downloadStartTime);
      bars = storedBars.concat(missingBars);
    } else {
      this.log(`${symbol} already up to date`);
    }

    await this.addFundingRates(storedBars);
    return bars;
  }

  public async getFundingRate(symbol: string, openTime: number, timeframe: Timeframe): Promise<number> {
    const endTime: number = calcBarCloseTime(openTime, timeframe, this.exchange) - 1;
    const fundingPayments: FundingPayment[] = await this.getFundingPayments(symbol, openTime, endTime);
    return fundingPayments.reduce((fundingRate: number, fundingPayment: FundingPayment) => fundingRate + fundingPayment.rate, 0);
  }

  protected abstract fetchFundingPayments(symbol: string, startTime: number, endTime: number): Promise<FundingPayment[]>;

  protected async addFundingRates(bars: Bar[]): Promise<void> {
    if (!bars.length) return;
    const symbol: string = bars[0].symbol;
    const startTime: number = bars[0].times.open;
    const endTime: number = calcBarCloseTime(bars.at(-1)!.times.open, bars[0].timeframe, this.exchange) - 1;
    this.assignFundingPayments(bars, await this.getFundingPayments(symbol, startTime, endTime));
  }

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
