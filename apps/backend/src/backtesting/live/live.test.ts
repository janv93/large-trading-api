import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Bar, Exchange, Timeframe } from '@shared';
import { LivePriceTick } from '@interfaces';
import { EventEmitter } from 'events';
import { MessagePort } from 'worker_threads';

class FakeWorker extends EventEmitter {
  public readonly messages: LivePriceTick[] = [];
  public terminated = false;

  public constructor(
    _path: string,
    public readonly options: { workerData: { barsPort: MessagePort; fundingPort: MessagePort } },
  ) {
    super();
  }

  public postMessage(message: LivePriceTick): void {
    this.messages.push(message);
  }

  public async terminate(): Promise<number> {
    this.terminated = true;
    this.options.workerData.barsPort.close();
    this.options.workerData.fundingPort.close();
    return 0;
  }
}

function createBar(openTime: number): Bar {
  return {
    symbol: 'BTCUSDT',
    exchange: Exchange.Binance,
    timeframe: Timeframe._1Minute,
    times: { open: openTime },
    prices: { open: 10, high: 10, low: 10, close: 10 },
    volume: 100,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}

let clientDisconnect: any;

function loadLive(workers: FakeWorker[], binance: object, kucoin: object): any {
  jest.doMock('worker_threads', () => ({
    ...jest.requireActual<object>('worker_threads'),
    Worker: class extends FakeWorker {
      public constructor(path: string, options: { workerData: { barsPort: MessagePort; fundingPort: MessagePort } }) {
        super(path, options);
        workers.push(this);
      }
    },
  }));

  jest.doMock('../../exchanges/binance', () => ({ __esModule: true, default: binance }));
  jest.doMock('../../exchanges/kucoin', () => ({ __esModule: true, default: kucoin }));
  jest.doMock('../../exchanges/alpaca', () => ({ __esModule: true, default: {} }));

  let liveClass: any;

  jest.isolateModules(() => {
    liveClass = require('./live').default;
    clientDisconnect = require('../../client-disconnect').default;
  });

  return liveClass;
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('worker_threads');
  jest.dontMock('../../exchanges/binance');
  jest.dontMock('../../exchanges/kucoin');
  jest.dontMock('../../exchanges/alpaca');
});

describe('live', () => {
  it('sends a worker the next price only after it answered, forwards only changed bars and answers requests for missing bars', async () => {
    const workers: FakeWorker[] = [];

    const binance = {
      fetchPriceTicks: jest.fn<(timeoutMs: number) => Promise<Map<string, LivePriceTick>>>(
        async () => new Map([['BTCUSDT', { price: 11, time: 60_500 }]]),
      ),
      getBarsFromStartUntilNow: jest.fn<(symbol: string, startTime: number, timeframe: Timeframe) => Promise<Bar[]>>(async () => [
        createBar(60_000),
        createBar(120_000),
      ]),
    };

    const liveClass = loadLive(workers, binance, {});
    const abortController = new AbortController();
    const forwardedBars: Bar[][] = [];
    jest.useFakeTimers();

    const running: Promise<void> = clientDisconnect.run(abortController.signal, () =>
      new liveClass().run([[createBar(0)]], 'strategies/ema.js', {}, 0, (bars: Bar[]) => forwardedBars.push(bars)),
    );

    await jest.advanceTimersByTimeAsync(0);

    expect(workers[0].messages).toEqual([]);

    workers[0].emit('message', [createBar(0)]);
    await jest.advanceTimersByTimeAsync(1000);

    expect(workers[0].messages).toEqual([{ price: 11, time: 60_500 }]);
    expect(binance.fetchPriceTicks).toHaveBeenCalledWith(1000);

    await jest.advanceTimersByTimeAsync(1000);

    expect(workers[0].messages).toHaveLength(1);

    workers[0].emit('message', []);
    await jest.advanceTimersByTimeAsync(1000);

    expect(workers[0].messages).toHaveLength(2);
    expect(forwardedBars).toEqual([[createBar(0)]]);

    const missingBars = new Promise<Bar[]>((resolve) => workers[0].options.workerData.barsPort.once('message', resolve));
    workers[0].options.workerData.barsPort.postMessage(60_000);

    expect(await missingBars).toEqual([createBar(60_000), createBar(120_000)]);
    expect(binance.getBarsFromStartUntilNow).toHaveBeenCalledWith('BTCUSDT', 60_000, Timeframe._1Minute);

    abortController.abort();
    await running;
    expect(workers[0].terminated).toBe(true);
  });

  it('tells the worker when its missing bars cannot be fetched', async () => {
    const workers: FakeWorker[] = [];

    const binance = {
      fetchPriceTicks: () => new Promise(() => undefined),
      getBarsFromStartUntilNow: async () => {
        throw new Error('bar download failed');
      },
    };

    const liveClass = loadLive(workers, binance, {});
    const abortController = new AbortController();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.useFakeTimers();
    const running: Promise<void> = clientDisconnect.run(abortController.signal, () =>
      new liveClass().run([[createBar(0)]], 'strategies/ema.js', {}, 0, () => undefined),
    );
    await jest.advanceTimersByTimeAsync(0);

    const missingBars = new Promise<Bar[] | null>((resolve) => workers[0].options.workerData.barsPort.once('message', resolve));
    workers[0].options.workerData.barsPort.postMessage(60_000);

    expect(await missingBars).toBeNull();

    abortController.abort();
    await running;
  });

  it('answers a worker with the funding paid in the time range it asks for', async () => {
    const workers: FakeWorker[] = [];

    const binance = {
      fetchPriceTicks: () => new Promise(() => undefined),
      getFundingRate: jest.fn<(symbol: string, startTime: number, endTime: number) => Promise<number>>(async () => 0.001),
    };

    const liveClass = loadLive(workers, binance, {});
    const abortController = new AbortController();
    jest.useFakeTimers();
    const running: Promise<void> = clientDisconnect.run(abortController.signal, () =>
      new liveClass().run([[createBar(0)]], 'strategies/ema.js', {}, 0, () => undefined),
    );
    await jest.advanceTimersByTimeAsync(0);

    const fundingRate = new Promise<number | null>((resolve) => workers[0].options.workerData.fundingPort.once('message', resolve));
    workers[0].options.workerData.fundingPort.postMessage({ startTime: 60_000, endTime: 179_999 });

    expect(await fundingRate).toBe(0.001);
    expect(binance.getFundingRate).toHaveBeenCalledWith('BTCUSDT', 60_000, 179_999);

    abortController.abort();
    await running;
  });

  it('tells the worker when the funding of its completed bar cannot be fetched', async () => {
    const workers: FakeWorker[] = [];

    const binance = {
      fetchPriceTicks: () => new Promise(() => undefined),
      getFundingRate: async () => {
        throw new Error('funding download failed');
      },
    };

    const liveClass = loadLive(workers, binance, {});
    const abortController = new AbortController();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.useFakeTimers();
    const running: Promise<void> = clientDisconnect.run(abortController.signal, () =>
      new liveClass().run([[createBar(0)]], 'strategies/ema.js', {}, 0, () => undefined),
    );
    await jest.advanceTimersByTimeAsync(0);

    const fundingRate = new Promise<number | null>((resolve) => workers[0].options.workerData.fundingPort.once('message', resolve));
    workers[0].options.workerData.fundingPort.postMessage({ startTime: 60_000, endTime: 179_999 });

    expect(await fundingRate).toBeNull();

    abortController.abort();
    await running;
  });

  it('tells the worker when the funding of its completed bar does not arrive within 30 seconds and cancels the request', async () => {
    const workers: FakeWorker[] = [];
    let markRequested: () => void;
    const requested = new Promise<void>((resolve) => (markRequested = resolve));
    let fundingRequestSignal: AbortSignal | undefined;

    const binance = {
      fetchPriceTicks: () => new Promise(() => undefined),
      getFundingRate: () => {
        fundingRequestSignal = clientDisconnect.signal;
        markRequested();
        return new Promise(() => undefined);
      },
    };

    const liveClass = loadLive(workers, binance, {});
    const abortController = new AbortController();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.useFakeTimers();
    const running: Promise<void> = clientDisconnect.run(abortController.signal, () =>
      new liveClass().run([[createBar(0)]], 'strategies/ema.js', {}, 0, () => undefined),
    );
    await jest.advanceTimersByTimeAsync(0);

    const fundingRate = new Promise<number | null>((resolve) => workers[0].options.workerData.fundingPort.once('message', resolve));
    workers[0].options.workerData.fundingPort.postMessage({ startTime: 60_000, endTime: 179_999 });
    await requested;
    await jest.advanceTimersByTimeAsync(29_999);

    expect(fundingRequestSignal!.aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(1);

    expect(await fundingRate).toBeNull();
    expect(fundingRequestSignal!.aborted).toBe(true);

    abortController.abort();
    await running;
  });

  it('ends right away when no ticker has bars', async () => {
    const liveClass = loadLive([], {}, {});

    await new liveClass().run([], 'strategies/ema.js', {}, 0, () => undefined);
  });

  it('keeps sending prices from one exchange while another exchange does not answer', async () => {
    const workers: FakeWorker[] = [];
    const binance = { fetchPriceTicks: () => new Promise(() => undefined) };
    const kucoin = { fetchPriceTicks: async () => new Map([['XBTUSDTM', { price: 11, time: 60_500 }]]) };
    const liveClass = loadLive(workers, binance, kucoin);
    const abortController = new AbortController();
    jest.useFakeTimers();

    const running: Promise<void> = clientDisconnect.run(abortController.signal, () =>
      new liveClass().run(
        [[createBar(0)], [{ ...createBar(0), symbol: 'XBTUSDTM', exchange: Exchange.Kucoin }]],
        'strategies/ema.js',
        {},
        0,
        () => undefined,
      ),
    );

    await jest.advanceTimersByTimeAsync(0);
    workers[1].emit('message', []);
    await jest.advanceTimersByTimeAsync(1000);
    workers[1].emit('message', []);
    await jest.advanceTimersByTimeAsync(1000);
    abortController.abort();
    await running;

    expect(workers[1].messages).toHaveLength(2);
  });
});
