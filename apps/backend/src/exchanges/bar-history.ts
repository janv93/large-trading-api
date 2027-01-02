import { MS_PER_MINUTE } from '@constants';
import { ArchivedBarDay, BarBlockRange, TimeRange } from '@interfaces';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { calcBarCloseTime, calcMaxOpenTimeOfCompletedBar, calcNextBarOpenTime, clock, getGaps, timeframeToMilliseconds } from '@utils';
import database from '../data/database';
import alpaca from './alpaca';
import barArchive from './bar-archive';
import BaseExchange from './base-exchange';
import binance from './binance';
import fundingHistory from './funding-history';
import kucoin from './kucoin';

class BarHistory {
  private readonly exchanges = { [Exchange.Alpaca]: alpaca, [Exchange.Binance]: binance, [Exchange.Kucoin]: kucoin };
  private readonly BAR_UPDATE_DELAY_MS = 30_000;
  private readonly SIP_DELAY_MS = 15 * MS_PER_MINUTE;

  public async getBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, newestBarCount: number, fetchLatest = false): Promise<Bars> {
    const { exchange, symbol, feed } = exchangeSymbol;
    if (exchange === Exchange.Alpaca && !feed) throw new Error('An Alpaca feed is required');

    const storedRanges: BarBlockRange[] = await database.readBarBlockRanges(symbol, timeframe, exchange, feed);
    const lastStoredOpenTime: number | undefined = this.getLastOpenTime(storedRanges);
    const lastBarFetchTime: number | undefined = await database.readLastBarFetchTime(symbol, timeframe, exchange, feed);
    let newestRanges: BarBlockRange[] = this.getNewestRanges(storedRanges, newestBarCount, storedRanges.at(-1)?.endTime ?? 0);

    if (
      fetchLatest ||
      !this.hasEnoughBars(newestRanges, newestBarCount) ||
      this.isDownloadDue(exchangeSymbol, timeframe, lastStoredOpenTime, lastBarFetchTime)
    ) {
      if (exchange === Exchange.Alpaca) {
        await alpaca.deleteBarHistoryOnNewStockSplit(symbol, lastBarFetchTime ?? lastStoredOpenTime ?? clock.now());
      }

      newestRanges = await this.downloadMissingBars(exchangeSymbol, timeframe, newestBarCount);
    }

    const bars: Bars = await database.readBars(symbol, timeframe, exchange, newestRanges[0].startTime, feed);

    if (fetchLatest) {
      const exchangeClient: BaseExchange = this.exchanges[exchange];
      const startTime: number = bars.lengthAtIndex ? bars.openTimes.at(bars.index) + 1 : newestRanges[0].endTime;
      bars.append(await exchangeClient.getBarsFromStartUntilNow(symbol, startTime, timeframe, feed));
    }

    const newestBars: Bars = bars.getNewestBars(newestBarCount);
    await fundingHistory.addFundingRates(newestBars);
    return newestBars;
  }

  private isDownloadDue(
    exchangeSymbol: ExchangeSymbol,
    timeframe: Timeframe,
    lastStoredOpenTime: number | undefined,
    lastBarFetchTime: number | undefined,
  ): boolean {
    if (lastStoredOpenTime === undefined) return true;
    const { exchange, symbol, feed } = exchangeSymbol;
    const now: number = clock.now();
    const minDownloadIntervalMs: number = timeframe.endsWith('m') ? 15 * MS_PER_MINUTE : 3 * timeframeToMilliseconds(timeframe);
    if (lastBarFetchTime !== undefined && now - lastBarFetchTime < minDownloadIntervalMs) return false;

    const barDelayMs: number = this.getBarDelayMs(exchangeSymbol);

    const startTime: number =
      lastBarFetchTime === undefined
        ? calcBarCloseTime(lastStoredOpenTime, timeframe, exchange)
        : calcNextBarOpenTime(lastStoredOpenTime, timeframe, exchange, lastBarFetchTime - barDelayMs);
    const endTime: number = calcNextBarOpenTime(lastStoredOpenTime, timeframe, exchange, now - barDelayMs);

    if (startTime < endTime) {
      if (exchange !== Exchange.Alpaca) return true;
      if (alpaca.wasMarketOpenDuring(startTime, endTime, feed!)) return true;
    }

    this.exchanges[exchange].logBarsUpToDate(symbol);
    return false;
  }

  private getBarDelayMs({ exchange, feed }: ExchangeSymbol): number {
    const isSip: boolean = exchange === Exchange.Alpaca && feed === AlpacaFeed.Sip;
    return isSip ? this.SIP_DELAY_MS : this.BAR_UPDATE_DELAY_MS;
  }

  private async downloadMissingBars(
    exchangeSymbol: ExchangeSymbol,
    timeframe: Timeframe,
    newestBarCount: number,
  ): Promise<BarBlockRange[]> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const downloadStartTime: number = clock.now();
    const endTime: number = calcMaxOpenTimeOfCompletedBar(downloadStartTime - this.getBarDelayMs(exchangeSymbol), timeframe, exchange) + 1;

    const storedRanges: BarBlockRange[] = await database.readBarBlockRanges(symbol, timeframe, exchange, feed);
    const lastStoredOpenTime: number | undefined = this.getLastOpenTime(storedRanges);
    const startTimeWithoutBars: number = lastStoredOpenTime === undefined ? 0 : lastStoredOpenTime + 1;
    await database.deleteTimeRangeSince(symbol, timeframe, exchange, startTimeWithoutBars, feed);

    await this.downloadNewestBars(exchangeSymbol, timeframe, { startTime: startTimeWithoutBars, endTime });
    const newestRanges: BarBlockRange[] = await this.downloadOlderBars(exchangeSymbol, timeframe, newestBarCount, endTime);
    await database.updateLastBarFetchTime(symbol, timeframe, exchange, downloadStartTime, feed);
    return newestRanges;
  }

  private async downloadNewestBars(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, timeRange: TimeRange): Promise<void> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const { startTime, endTime } = timeRange;
    const exchangeClient: BaseExchange = this.exchanges[exchange];

    if (endTime - startTime <= exchangeClient.getMaxRequestDuration(timeframe)) {
      await database.writeBars(await exchangeClient.getBarsInParallel(symbol, timeframe, timeRange, feed), timeRange);
    } else {
      const bars: Bars = await exchangeClient.getNewestBars(symbol, timeframe, endTime, feed);
      await database.writeBars(bars, { startTime: bars.lengthAtIndex ? bars.openTimes.at(0) : startTime, endTime });
    }
  }

  private async downloadOlderBars(
    exchangeSymbol: ExchangeSymbol,
    timeframe: Timeframe,
    newestBarCount: number,
    endTime: number,
  ): Promise<BarBlockRange[]> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const exchangeClient: BaseExchange = this.exchanges[exchange];
    let durationFactor = 1;

    while (true) {
      const storedRanges: BarBlockRange[] = await database.readBarBlockRanges(symbol, timeframe, exchange, feed);
      const newestRanges: BarBlockRange[] = this.getNewestRanges(storedRanges, newestBarCount, endTime);
      if (this.hasEnoughBars(newestRanges, newestBarCount)) return newestRanges;

      if (newestRanges[0].barCount === 0) {
        await this.downloadNewestBars(exchangeSymbol, timeframe, { startTime: 0, endTime: newestRanges[0].startTime });
        durationFactor = 1;
        continue;
      }

      const missingDurationMs: number = (newestBarCount - this.countBars(newestRanges)) * timeframeToMilliseconds(timeframe);
      const durationMs: number = Math.max(missingDurationMs * durationFactor, exchangeClient.getMaxRequestDuration(timeframe));
      const startTime: number = Math.max(newestRanges[0].startTime - durationMs, 0);

      if (startTime < storedRanges[0].startTime) {
        await this.writeTimeBeforeFirstBar(exchangeSymbol, timeframe, storedRanges[0].startTime);
      } else {
        const gaps: TimeRange[] = getGaps(storedRanges, { startTime, endTime });
        const barsByGap: Bars[] = await Promise.all(gaps.map((gap) => this.getBarsInGap(exchangeSymbol, timeframe, gap)));

        for (const [i, gap] of gaps.entries()) {
          await database.writeBars(barsByGap[i], gap);
        }

        durationFactor *= 2;
      }
    }
  }

  private async getBarsInGap(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, gap: TimeRange): Promise<Bars> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const exchangeClient: BaseExchange = this.exchanges[exchange];
    const archivedDays: ArchivedBarDay[] = await barArchive.getDays(exchangeSymbol, timeframe, gap);

    const unarchivedBars: Bars[] = await Promise.all(
      getGaps(archivedDays, gap).map((timeRange) => exchangeClient.getBarsInParallel(symbol, timeframe, timeRange, feed)),
    );

    const bars = new Bars(exchangeSymbol, timeframe);

    [...archivedDays.map((day) => day.bars), ...unarchivedBars]
      .filter((partialBars) => partialBars.lengthAtIndex > 0)
      .sort((a, b) => a.openTimes.at(0) - b.openTimes.at(0))
      .forEach((partialBars) => bars.append(partialBars));

    return bars;
  }

  private async writeTimeBeforeFirstBar(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, oldestStoredTime: number): Promise<void> {
    const { exchange, symbol, feed } = exchangeSymbol;
    const exchangeClient: BaseExchange = this.exchanges[exchange];
    const firstOpenTime: number | undefined = await exchangeClient.getFirstOpenTime(symbol, timeframe, 0, feed);
    if (firstOpenTime === undefined) throw new Error('no bars');
    await database.writeBars(new Bars(exchangeSymbol, timeframe), { startTime: 0, endTime: Math.min(firstOpenTime, oldestStoredTime) });
  }

  private getNewestRanges(storedRanges: BarBlockRange[], newestBarCount: number, endTime: number): BarBlockRange[] {
    const newestRanges: BarBlockRange[] = [];
    let nextStartTime: number = endTime;

    for (const storedRange of storedRanges.toReversed()) {
      if (storedRange.endTime < nextStartTime || this.hasEnoughBars(newestRanges, newestBarCount)) break;
      newestRanges.unshift(storedRange);
      nextStartTime = storedRange.startTime;
    }

    return newestRanges;
  }

  private hasEnoughBars(newestRanges: BarBlockRange[], newestBarCount: number): boolean {
    return this.countBars(newestRanges) >= newestBarCount || newestRanges[0]?.startTime === 0;
  }

  private getLastOpenTime(blockRanges: BarBlockRange[]): number | undefined {
    return blockRanges.findLast((blockRange) => blockRange.barCount > 0)?.lastOpenTime;
  }

  private countBars(blockRanges: BarBlockRange[]): number {
    return blockRanges.reduce((sum, blockRange) => sum + blockRange.barCount, 0);
  }
}

export default new BarHistory();
