import { MS_PER_HOUR } from '@constants';
import { ArchivedFundingMonth, ArchivePeriod, FundingPayment, TimeRange } from '@interfaces';
import { Bars, Exchange, ExchangeSymbol } from '@shared';
import { calcBarCloseTime, getCalendarRanges, getGaps, isInTimeRange, splitTimeRange } from '@utils';
import database from '../data/database';
import binance, { Binance } from './binance';
import kucoin, { Kucoin } from './kucoin';

class FundingHistory {
  // Alpaca has no funding rates yet
  private readonly exchanges = { [Exchange.Binance]: binance, [Exchange.Kucoin]: kucoin };
  private readonly unconfirmedRanges = new Map<string, TimeRange>();

  public async getFundingRate({ exchange, symbol }: ExchangeSymbol, startTime: number, endTime: number): Promise<number> {
    if (exchange === Exchange.Alpaca) return 0;
    const timeRange: TimeRange = { startTime, endTime: endTime + 1 };
    const fundingPayments: FundingPayment[] = await this.getFundingPayments(this.exchanges[exchange], symbol, timeRange);
    return fundingPayments.reduce((fundingRate: number, fundingPayment: FundingPayment) => fundingRate + fundingPayment.rate, 0);
  }

  public async addFundingRates(bars: Bars, startTime?: number): Promise<void> {
    const { exchange, symbol } = bars;
    if (exchange === Exchange.Alpaca || !bars.lengthAtIndex) return;
    const endTime: number = calcBarCloseTime(bars.openTimes.at(bars.index), bars.timeframe, exchange);
    const timeRange: TimeRange = { startTime: startTime ?? bars.openTimes.at(0), endTime };
    this.assignFundingPayments(bars, await this.getFundingPayments(this.exchanges[exchange], symbol, timeRange));
  }

  private async getFundingPayments(exchangeClient: Binance | Kucoin, symbol: string, timeRange: TimeRange): Promise<FundingPayment[]> {
    const { exchange } = exchangeClient;
    const storedRanges: TimeRange[] = await database.readFundingRanges(exchange, symbol);
    const newestStoredRange: TimeRange | undefined = storedRanges.at(-1);
    const downloadRange: TimeRange = { ...timeRange, startTime: this.calcDownloadStartTime(exchangeClient, timeRange, newestStoredRange) };
    const gaps: TimeRange[] = getGaps(storedRanges, downloadRange).filter((gap) => this.hasNewPossiblePayment(exchange, symbol, gap));
    const paymentsByGap: FundingPayment[][] = await Promise.all(
      gaps.map((gap) => this.getFundingPaymentsInGap(exchangeClient, symbol, gap)),
    );

    for (const [i, gap] of gaps.entries()) {
      if (newestStoredRange && gap.endTime <= newestStoredRange.startTime) {
        await database.writeFundingPayments(exchange, symbol, paymentsByGap[i], gap);
      } else {
        await this.writeNewestFundingPayments(exchange, symbol, paymentsByGap[i], gap);
      }
    }

    return database.readFundingPayments(exchange, symbol, timeRange);
  }

  private calcDownloadStartTime(
    exchangeClient: Binance | Kucoin,
    { startTime, endTime }: TimeRange,
    newestStoredRange?: TimeRange,
  ): number {
    if (!newestStoredRange || endTime - newestStoredRange.endTime > this.calcMaxRequestDuration(exchangeClient)) return startTime;
    return Math.min(startTime, newestStoredRange.endTime);
  }

  private async writeNewestFundingPayments(
    exchange: Exchange,
    symbol: string,
    fundingPayments: FundingPayment[],
    { startTime, endTime }: TimeRange,
  ): Promise<void> {
    let unconfirmedStartTime: number = startTime;

    if (fundingPayments.length) {
      unconfirmedStartTime = fundingPayments.at(-1)!.time + 1;
      await database.writeFundingPayments(exchange, symbol, fundingPayments, { startTime, endTime: unconfirmedStartTime });
    }

    this.unconfirmedRanges.set(this.getRangeKey(exchange, symbol), { startTime: unconfirmedStartTime, endTime });
  }

  private hasNewPossiblePayment(exchange: Exchange, symbol: string, { startTime, endTime }: TimeRange): boolean {
    const unconfirmedRange: TimeRange | undefined = this.unconfirmedRanges.get(this.getRangeKey(exchange, symbol));
    const isStartRequested: boolean = unconfirmedRange !== undefined && unconfirmedRange.startTime <= startTime;
    const requestedUntilTime: number = isStartRequested ? Math.max(unconfirmedRange!.endTime, startTime) : startTime;
    const nextPossiblePaymentTime: number = Math.ceil(requestedUntilTime / MS_PER_HOUR) * MS_PER_HOUR;
    return nextPossiblePaymentTime < endTime;
  }

  private getRangeKey(exchange: Exchange, symbol: string): string {
    return `${exchange}:${symbol}`;
  }

  private async getFundingPaymentsInGap(exchangeClient: Binance | Kucoin, symbol: string, gap: TimeRange): Promise<FundingPayment[]> {
    const archivedMonths: ArchivedFundingMonth[] = await this.getArchivedMonths(exchangeClient, symbol, gap);

    const unarchivedPayments: FundingPayment[][] = await Promise.all(
      getGaps(archivedMonths, gap).map((timeRange) => this.getFundingPaymentsInParallel(exchangeClient, symbol, timeRange)),
    );

    return [...archivedMonths.flatMap((month) => month.fundingPayments), ...unarchivedPayments.flat()]
      .filter((fundingPayment) => isInTimeRange(fundingPayment.time, gap))
      .sort((a, b) => a.time - b.time);
  }

  private async getArchivedMonths(exchangeClient: Binance | Kucoin, symbol: string, timeRange: TimeRange): Promise<ArchivedFundingMonth[]> {
    const fitsIntoOneRequest: boolean = timeRange.endTime - timeRange.startTime <= this.calcMaxRequestDuration(exchangeClient);
    if (exchangeClient.exchange !== Exchange.Binance || fitsIntoOneRequest) return [];

    const months: ArchivedFundingMonth[] = await Promise.all(
      getCalendarRanges(timeRange, ArchivePeriod.Month).map(async (month) => ({
        ...month,
        fundingPayments: await binance.getFundingPaymentsOfArchivedMonth(symbol, month.startTime),
      })),
    );

    return months.filter((month) => month.fundingPayments.length > 0);
  }

  private async getFundingPaymentsInParallel(
    exchangeClient: Binance | Kucoin,
    symbol: string,
    timeRange: TimeRange,
  ): Promise<FundingPayment[]> {
    const requestRanges: TimeRange[] = splitTimeRange(timeRange, this.calcMaxRequestDuration(exchangeClient));
    const paymentsByRequest: FundingPayment[][] = await Promise.all(
      requestRanges.map((requestRange) => exchangeClient.fetchFundingPayments(symbol, requestRange)),
    );
    return paymentsByRequest.flat();
  }

  private calcMaxRequestDuration(exchangeClient: Binance | Kucoin): number {
    return (exchangeClient.FUNDING_PAYMENTS_PER_REQUEST - 1) * 8 * MS_PER_HOUR;
  }

  private assignFundingPayments(bars: Bars, fundingPayments: FundingPayment[]): void {
    let paymentIndex = 0;

    for (let i = 0; i < bars.lengthAtIndex; i++) {
      const closeTime: number = calcBarCloseTime(bars.openTimes.at(i), bars.timeframe, bars.exchange);
      let fundingRate = 0;

      while (paymentIndex < fundingPayments.length && fundingPayments[paymentIndex].time < closeTime) {
        fundingRate += fundingPayments[paymentIndex].rate;
        paymentIndex++;
      }

      bars.fundingRates.set(i, fundingRate);
    }
  }
}

export default new FundingHistory();
