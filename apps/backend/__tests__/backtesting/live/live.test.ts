import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AlpacaFeed, Bars, Exchange, ExchangeSymbol, FrameType, Timeframe, decodeBars, encodeBars, encodeFrameHeader } from '@shared';
import { LivePriceTick } from '@interfaces';
import { EventEmitter, once } from 'events';
import { PassThrough } from 'stream';
import { MessagePort } from 'worker_threads';
import Run from '../../../src/backtesting/run';
import { createBarRow, createBars, getRows } from '../../bar-helpers';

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

interface FakeModules {
  binance?: object;
  kucoin?: object;
  alpaca?: object;
  fundingHistory?: object;
}

let executionContext: any;

function loadLive(workers: FakeWorker[], { binance = {}, kucoin = {}, alpaca = {}, fundingHistory = {} }: FakeModules): any {
  jest.doMock('worker_threads', () => ({
    ...jest.requireActual<object>('worker_threads'),
    Worker: class extends FakeWorker {
      public constructor(path: string, options: { workerData: { barsPort: MessagePort; fundingPort: MessagePort } }) {
        super(path, options);
        workers.push(this);
      }
    },
  }));

  jest.doMock('../../../src/exchanges/binance', () => ({ __esModule: true, default: binance }));
  jest.doMock('../../../src/exchanges/kucoin', () => ({ __esModule: true, default: kucoin }));
  jest.doMock('../../../src/exchanges/alpaca', () => ({ __esModule: true, default: alpaca }));
  jest.doMock('../../../src/exchanges/funding-history', () => ({ __esModule: true, default: fundingHistory }));

  let liveClass: any;

  jest.isolateModules(() => {
    liveClass = require('../../../src/backtesting/live/live').default;
    executionContext = require('../../../src/execution-context').default;
  });

  return liveClass;
}

function startLive(
  liveClass: any,
  abortController: AbortController,
  tickers: Bars[] = [createBars([createBarRow(0, 10)])],
  output = new PassThrough(),
): Promise<void> {
  const run = new Run(true, abortController);
  const live = new liveClass(run);
  return executionContext.run(run.signal, () => live.run(tickers, 'strategies/ema.js', {}, 0, output));
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('worker_threads');
  jest.dontMock('../../../src/exchanges/binance');
  jest.dontMock('../../../src/exchanges/kucoin');
  jest.dontMock('../../../src/exchanges/alpaca');
  jest.dontMock('../../../src/exchanges/funding-history');
});

describe('live', () => {
  it('sends a worker the next price only after it answered, forwards only changed bars and answers requests for missing bars', async () => {
    const workers: FakeWorker[] = [];
    const HISTORICAL_BARS: Bars = createBars([createBarRow(0, 10)]);
    const MISSING_BARS: Bars = createBars([createBarRow(60_000, 10), createBarRow(120_000, 10)]);

    const binance = {
      fetchPriceTicks: jest.fn<(timeoutMs: number) => Promise<Map<string, LivePriceTick>>>(
        async () => new Map([['BTCUSDT', { price: 11, time: 60_500 }]]),
      ),
      getBarsFromStartUntilNow: jest.fn<(symbol: string, startTime: number, timeframe: Timeframe) => Promise<Bars>>(
        async () => MISSING_BARS,
      ),
    };

    const fundingHistory = {
      addFundingRates: jest.fn<(bars: Bars, startTime: number) => Promise<void>>(async (bars) => bars.fundingRates.set(1, 0.001)),
    };

    const liveClass = loadLive(workers, { binance, fundingHistory });
    const abortController = new AbortController();
    const output = new PassThrough();
    jest.useFakeTimers();

    const running: Promise<void> = startLive(liveClass, abortController, [HISTORICAL_BARS], output);

    await jest.advanceTimersByTimeAsync(0);

    expect(workers[0].messages).toEqual([]);

    workers[0].emit('message', encodeBars(HISTORICAL_BARS));
    await jest.advanceTimersByTimeAsync(1000);

    expect(workers[0].messages).toEqual([{ price: 11, time: 60_500 }]);
    expect(binance.fetchPriceTicks).toHaveBeenCalledWith(1000);

    await jest.advanceTimersByTimeAsync(1000);

    expect(workers[0].messages).toHaveLength(1);

    workers[0].emit('message', undefined);
    await jest.advanceTimersByTimeAsync(1000);

    expect(workers[0].messages).toHaveLength(2);
    const encodedBars: Uint8Array = encodeBars(HISTORICAL_BARS);
    expect(output.read()).toEqual(Buffer.concat([encodeFrameHeader(FrameType.Bars, encodedBars.length), encodedBars]));

    const missingBars = new Promise<Uint8Array>((resolve) => workers[0].options.workerData.barsPort.once('message', resolve));
    workers[0].options.workerData.barsPort.postMessage(60_000);

    expect(getRows(decodeBars(await missingBars))).toEqual([
      createBarRow(60_000, 10),
      { ...createBarRow(120_000, 10), fundingRate: 0.001 },
    ]);
    expect(fundingHistory.addFundingRates).toHaveBeenCalledWith(MISSING_BARS, 60_000);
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

    const liveClass = loadLive(workers, { binance });
    const abortController = new AbortController();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.useFakeTimers();
    const running: Promise<void> = startLive(liveClass, abortController);
    await jest.advanceTimersByTimeAsync(0);

    const missingBars = new Promise<Uint8Array | null>((resolve) => workers[0].options.workerData.barsPort.once('message', resolve));
    workers[0].options.workerData.barsPort.postMessage(60_000);

    expect(await missingBars).toBeNull();

    abortController.abort();
    await running;
  });

  it('answers a worker with the funding paid in the time range it asks for', async () => {
    const workers: FakeWorker[] = [];
    const BARS: Bars = createBars([createBarRow(0, 10)]);

    const binance = {
      fetchPriceTicks: () => new Promise(() => undefined),
    };

    const fundingHistory = {
      getFundingRate: jest.fn<(exchangeSymbol: ExchangeSymbol, startTime: number, endTime: number) => Promise<number>>(async () => 0.001),
    };

    const liveClass = loadLive(workers, { binance, fundingHistory });
    const abortController = new AbortController();
    jest.useFakeTimers();
    const running: Promise<void> = startLive(liveClass, abortController, [BARS]);
    await jest.advanceTimersByTimeAsync(0);

    const fundingRate = new Promise<number | null>((resolve) => workers[0].options.workerData.fundingPort.once('message', resolve));
    workers[0].options.workerData.fundingPort.postMessage({ startTime: 60_000, endTime: 179_999 });

    expect(await fundingRate).toBe(0.001);
    expect(fundingHistory.getFundingRate).toHaveBeenCalledWith(BARS, 60_000, 179_999);

    abortController.abort();
    await running;
  });

  it('tells the worker when the funding of its completed bar cannot be fetched', async () => {
    const workers: FakeWorker[] = [];

    const binance = {
      fetchPriceTicks: () => new Promise(() => undefined),
    };

    const fundingHistory = {
      getFundingRate: async () => {
        throw new Error('funding download failed');
      },
    };

    const liveClass = loadLive(workers, { binance, fundingHistory });
    const abortController = new AbortController();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.useFakeTimers();
    const running: Promise<void> = startLive(liveClass, abortController);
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
    };

    const fundingHistory = {
      getFundingRate: () => {
        fundingRequestSignal = executionContext.signal;
        markRequested();

        return new Promise((_resolve, reject) => {
          fundingRequestSignal!.addEventListener('abort', () => reject(fundingRequestSignal!.reason), { once: true });
        });
      },
    };

    const liveClass = loadLive(workers, { binance, fundingHistory });
    const abortController = new AbortController();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.useFakeTimers();
    const running: Promise<void> = startLive(liveClass, abortController);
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

  it('discards a funding result that arrives after the worker was told to retry', async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const workers: FakeWorker[] = [];
    const requests = new EventEmitter();

    const binance = {
      fetchPriceTicks: async () => new Map(),
    };

    const fundingHistory = {
      getFundingRate: async () => {
        requests.emit('started');
        const [rate] = await once(requests, 'finished');
        return rate;
      },
    };

    const abortController = new AbortController();
    const running = startLive(loadLive(workers, { binance, fundingHistory }), abortController);
    const port: MessagePort = workers[0].options.workerData.fundingPort;
    const range = { startTime: 60_000, endTime: 179_999 };
    const firstReply = once(port, 'message');
    port.postMessage(range);
    await once(requests, 'started');
    await jest.advanceTimersByTimeAsync(30_000);
    expect(await firstReply).toEqual([null]);

    const nextReply = once(port, 'message');
    requests.emit('finished', 0.001);
    port.postMessage(range);
    await once(requests, 'started');
    requests.emit('finished', 0.002);
    expect(await nextReply).toEqual([0.002]);
    abortController.abort();
    await running;
  });

  it.each([false, true])('waits for a pending funding write on shutdown (worker failed = %s)', async (workerFailed) => {
    const workers: FakeWorker[] = [];
    let fundingSignal: AbortSignal;
    let priceSignal: AbortSignal;
    let markRequested!: () => void;
    const requested = new Promise<void>((resolve) => (markRequested = resolve));
    let finishWrite!: () => void;
    const write = new Promise<void>((resolve) => (finishWrite = resolve));

    const binance = {
      fetchPriceTicks: async () => {
        priceSignal = executionContext.signal;
        return new Map();
      },
    };

    const fundingHistory = {
      getFundingRate: async () => {
        fundingSignal = executionContext.signal;
        markRequested();
        await write;
        if (workerFailed) throw new Error('funding failed');
        return 0.001;
      },
    };

    const liveClass = loadLive(workers, { binance, fundingHistory });
    const abortController = new AbortController();
    const running = startLive(liveClass, abortController);

    const stopped = jest.fn();
    running.then(stopped, stopped);
    workers[0].options.workerData.fundingPort.postMessage({ startTime: 60_000, endTime: 179_999 });
    await requested;

    if (workerFailed) {
      workers[0].emit('error', new Error('worker failed'));
    } else {
      abortController.abort();
    }

    await new Promise((resolve) => setImmediate(resolve));
    expect(workers[0].terminated).toBe(true);
    expect(stopped).not.toHaveBeenCalled();
    const fundingCancelled: boolean = fundingSignal!.aborted;
    const pollingCancelled: boolean = priceSignal!.aborted;
    finishWrite();

    if (workerFailed) {
      await expect(running).rejects.toThrow('worker failed');
    } else {
      await running;
    }

    expect(stopped).toHaveBeenCalledTimes(1);
    expect(fundingCancelled).toBe(true);
    expect(pollingCancelled).toBe(true);
  });

  it('ends right away when no ticker has bars', async () => {
    const liveClass = loadLive([], {});

    await startLive(liveClass, new AbortController(), []);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('asks for stock prices only while the market is open (open = %s)', async (isInSession, expectedRequestCount) => {
    const fetchPriceTicks = jest.fn(async () => new Map());
    const liveClass = loadLive([], { alpaca: { isInSession: () => isInSession, fetchPriceTicks } });
    const abortController = new AbortController();
    jest.useFakeTimers();
    const stockBars: Bars = createBars([], { symbol: 'AAPL', exchange: Exchange.Alpaca, feed: AlpacaFeed.Iex });
    const running: Promise<void> = startLive(liveClass, abortController, [stockBars]);

    await jest.advanceTimersByTimeAsync(0);
    abortController.abort();
    await running;

    expect(fetchPriceTicks).toHaveBeenCalledTimes(expectedRequestCount);
  });

  it('keeps sending prices from one exchange while another exchange does not answer', async () => {
    const workers: FakeWorker[] = [];
    const binance = { fetchPriceTicks: () => new Promise(() => undefined) };
    const kucoin = { fetchPriceTicks: async () => new Map([['XBTUSDTM', { price: 11, time: 60_500 }]]) };
    const liveClass = loadLive(workers, { binance, kucoin });
    const abortController = new AbortController();
    jest.useFakeTimers();

    const tickers: Bars[] = [createBars(), createBars([], { symbol: 'XBTUSDTM', exchange: Exchange.Kucoin })];
    const running: Promise<void> = startLive(liveClass, abortController, tickers);

    await jest.advanceTimersByTimeAsync(0);
    workers[1].emit('message', undefined);
    await jest.advanceTimersByTimeAsync(1000);
    workers[1].emit('message', undefined);
    await jest.advanceTimersByTimeAsync(1000);
    abortController.abort();
    await running;

    expect(workers[1].messages).toHaveLength(2);
  });
});
