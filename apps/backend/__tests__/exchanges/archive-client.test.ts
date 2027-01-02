import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ArchivePeriod } from '@interfaces';
import { Timeframe } from '@shared';
import { createZipFile } from './archive-helpers';

const BASE_URL = 'https://archive.test/futures';

describe('archive client', () => {
  let status: number;
  let csv: string;
  let runningRequestCount: number;
  let highestRunningRequestCount: number;
  let archiveClient: any;

  const get = jest.fn(async (_url: string, config: any): Promise<any> => {
    highestRunningRequestCount = Math.max(highestRunningRequestCount, ++runningRequestCount);
    await Promise.resolve();
    runningRequestCount--;
    const response = { status, data: status === 200 ? createZipFile(csv) : Buffer.from('<Error>unavailable</Error>') };
    if (!config.validateStatus(status)) throw Object.assign(new Error('request failed'), { response });
    return response;
  });

  function getBarRows(startTime = 0): Promise<string[][]> {
    return archiveClient.getBarRows('BTCUSDT', Timeframe._5Minutes, ArchivePeriod.Day, startTime);
  }

  beforeEach(() => {
    status = 200;
    csv = '';
    runningRequestCount = 0;
    highestRunningRequestCount = 0;
    get.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.doMock('axios', () => ({ __esModule: true, default: { get } }));

    jest.isolateModules(() => {
      const archiveClientClass: any = require('../../src/exchanges/archive-client').default;
      archiveClient = new archiveClientClass(BASE_URL);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.dontMock('axios');
  });

  it('asks for the file of a month or a day', async () => {
    const START_TIME: number = Date.UTC(2026, 1, 1);
    await archiveClient.getBarRows('BTCUSDT', Timeframe._5Minutes, ArchivePeriod.Month, START_TIME);
    await archiveClient.getBarRows('BTCUSDT', Timeframe._5Minutes, ArchivePeriod.Day, START_TIME);
    await archiveClient.getFundingRows('BTCUSDT', ArchivePeriod.Month, START_TIME);

    expect(get.mock.calls.map(([url]) => url)).toEqual([
      `${BASE_URL}/monthly/klines/BTCUSDT/5m/BTCUSDT-5m-2026-02.zip`,
      `${BASE_URL}/daily/klines/BTCUSDT/5m/BTCUSDT-5m-2026-02-01.zip`,
      `${BASE_URL}/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-2026-02.zip`,
    ]);
  });

  it.each([
    { name: 'with a header row', file: 'open_time,open\n300000,1.5\n600000,2\n' },
    { name: 'without a header row', file: '300000,1.5\n600000,2' },
  ])('returns the rows of a file $name', async ({ file }) => {
    csv = file;

    expect(await getBarRows()).toEqual([
      ['300000', '1.5'],
      ['600000', '2'],
    ]);
  });

  it('returns no rows when the file does not exist', async () => {
    status = 404;

    expect(await getBarRows()).toEqual([]);
  });

  it('fails with a readable message when the archive does not answer properly', async () => {
    status = 503;
    const error: any = await getBarRows().catch((err) => err);

    expect(archiveClient.getErrorMessage(error)).toBe('Archive request failed with status code 503');
  });

  it('downloads a limited number of files at once', async () => {
    await Promise.all(Array.from({ length: 250 }, (_, i) => getBarRows(i * 24 * 60 * 60_000)));

    expect(get).toHaveBeenCalledTimes(250);
    expect(highestRunningRequestCount).toBe(100);
  });
});
