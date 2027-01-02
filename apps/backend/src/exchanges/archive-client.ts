import { ArchivePeriod } from '@interfaces';
import { Timeframe } from '@shared';
import axios, { AxiosResponse } from 'axios';
import { promisify } from 'util';
import { inflateRaw } from 'zlib';
import Base from '../base';
import RequestSlots from './request-slots';

export default class ArchiveClient extends Base {
  private readonly MAX_PARALLEL_REQUESTS = 100;
  private readonly requestSlots = new RequestSlots(this.MAX_PARALLEL_REQUESTS);

  public constructor(private readonly baseUrl: string) {
    super();
  }

  public getBarRows(symbol: string, timeframe: Timeframe, period: ArchivePeriod, startTime: number): Promise<string[][]> {
    return this.getRows(`${period}/klines/${symbol}/${timeframe}/${symbol}-${timeframe}-${this.getDate(period, startTime)}.zip`);
  }

  public getFundingRows(symbol: string, period: ArchivePeriod, startTime: number): Promise<string[][]> {
    return this.getRows(`${period}/fundingRate/${symbol}/${symbol}-fundingRate-${this.getDate(period, startTime)}.zip`);
  }

  private getDate(period: ArchivePeriod, startTime: number): string {
    const day: string = new Date(startTime).toISOString().split('T')[0];
    return period === ArchivePeriod.Month ? day.slice(0, -3) : day;
  }

  private getRows(filePath: string): Promise<string[][]> {
    return this.requestSlots.run(() => this.fetchRows(`${this.baseUrl}/${filePath}`));
  }

  private async fetchRows(url: string): Promise<string[][]> {
    this.log('GET ' + url);
    const response: AxiosResponse = await axios.get(url, { responseType: 'arraybuffer', validateStatus: () => true });
    if (response.status === 404) return [];
    if (response.status !== 200) throw new Error(`Archive request failed with status code ${response.status}`);
    const csv: string = await this.unzip(response.data);
    const rows: string[][] = csv.split('\n').map((line) => line.split(','));
    return rows.filter(([time]) => Number(time) > 0);
  }

  private async unzip(zipFile: Buffer): Promise<string> {
    const FIXED_HEADER_LENGTH = 30;
    const fileNameLength: number = zipFile.readUInt16LE(26);
    const extraFieldLength: number = zipFile.readUInt16LE(28);
    const compressedFile: Buffer = zipFile.subarray(FIXED_HEADER_LENGTH + fileNameLength + extraFieldLength);
    return (await promisify(inflateRaw)(compressedFile)).toString();
  }
}
