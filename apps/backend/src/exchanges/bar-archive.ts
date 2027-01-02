import { MS_PER_DAY } from '@constants';
import { ArchivedBarDay, ArchivePeriod, TimeRange } from '@interfaces';
import { Bars, Exchange, ExchangeSymbol, Timeframe } from '@shared';
import { getCalendarRanges, getGaps, timeframeToMilliseconds } from '@utils';
import binance, { Binance } from './binance';
import kucoin, { Kucoin } from './kucoin';

class BarArchive {
  private readonly exchanges = { [Exchange.Binance]: binance, [Exchange.Kucoin]: kucoin };

  public async getDays({ exchange, symbol }: ExchangeSymbol, timeframe: Timeframe, timeRange: TimeRange): Promise<ArchivedBarDay[]> {
    if (exchange === Exchange.Alpaca) return [];
    const exchangeClient: Binance | Kucoin = this.exchanges[exchange];
    if (timeRange.endTime - timeRange.startTime <= exchangeClient.getMaxRequestDuration(timeframe)) return [];
    const days: ArchivedBarDay[] = [];

    for (const period of exchangeClient.ARCHIVE_PERIODS) {
      if (!this.hasEnoughBarsPerFile(period, timeframe)) continue;
      const fileRanges: TimeRange[] = getGaps(days, timeRange).flatMap((missingRange) => getCalendarRanges(missingRange, period));

      const barsByFile: Bars[] = await Promise.all(
        fileRanges.map((fileRange) => exchangeClient.getArchivedBars(symbol, timeframe, period, fileRange.startTime)),
      );

      days.push(...barsByFile.flatMap((bars) => this.getUsableDays(bars, exchangeClient)));
      days.sort((a, b) => a.startTime - b.startTime);
    }

    return days;
  }

  private hasEnoughBarsPerFile(period: ArchivePeriod, timeframe: Timeframe): boolean {
    const MIN_BARS_PER_FILE = 200;
    const fileDurationMs: number = period === ArchivePeriod.Month ? 30 * MS_PER_DAY : MS_PER_DAY;
    return fileDurationMs / timeframeToMilliseconds(timeframe) >= MIN_BARS_PER_FILE;
  }

  private getUsableDays(bars: Bars, exchangeClient: Binance | Kucoin): ArchivedBarDay[] {
    const minBarCount: number = exchangeClient.HAS_BARS_WITHOUT_TRADES ? MS_PER_DAY / timeframeToMilliseconds(bars.timeframe) : 1;

    return [...this.getIndicesByDay(bars)]
      .filter(([_startTime, indices]) => indices.length >= minBarCount)
      .map(([startTime, indices]) => ({ startTime, endTime: startTime + MS_PER_DAY, bars: bars.select(indices) }));
  }

  private getIndicesByDay(bars: Bars): Map<number, number[]> {
    const indicesByDay = new Map<number, number[]>();

    for (const i of bars.getIndices()) {
      const openTime: number = bars.openTimes.at(i);
      const startTime: number = openTime - (openTime % MS_PER_DAY);
      const indices: number[] = indicesByDay.get(startTime) ?? [];
      indices.push(i);
      indicesByDay.set(startTime, indices);
    }

    return indicesByDay;
  }
}

export default new BarArchive();
