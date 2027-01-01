const { afterAll, beforeAll, describe, expect, it } = require('@jest/globals');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');
const { MessageChannel, Worker } = require('node:worker_threads');
const { FRAME_HEADER_BYTES, FrameType, decodeBars, encodeBars, getFrameContentLength, getFrameType } = require('@shared');
const { createBarRow, createBars, getOpenTimes, getRows } = require('./bar-helpers');
const { getTickPrices } = require('../src/backtesting/tick-simulation/tick-prices');

const projectDir = resolve(__dirname, '..');
const outputDir = resolve(projectDir, '../../dist/apps/backend-test');
const sourceDir = join(projectDir, 'src');
const FIXTURE_PREFIX = '.singleton-build-';

describe('bundled backend', () => {
  let fixtureDir;

  beforeAll(() => {
    // A killed test run leaves its fixture in src, where later builds would pick it up.
    const leftoverFixtures = readdirSync(sourceDir).filter((name) => name.startsWith(FIXTURE_PREFIX));

    for (const name of leftoverFixtures) {
      rmSync(join(sourceDir, name), { recursive: true, force: true });
    }

    rmSync(outputDir, { recursive: true, force: true });
    fixtureDir = mkdtempSync(join(sourceDir, FIXTURE_PREFIX));
    writeFileSync(join(fixtureDir, 'singleton.ts'), 'class FixtureSingleton {}\nexport default new FixtureSingleton();\n');
    writeFileSync(
      join(fixtureDir, 'consumer.ts'),
      "import singleton from './singleton';\nclass FixtureConsumer { public singleton = singleton; }\nexport default new FixtureConsumer();\n",
    );
    writeFileSync(
      join(fixtureDir, 'js-consumer.ts'),
      "import singleton from './singleton.js';\nclass FixtureJsConsumer { public singleton = singleton; }\nexport default new FixtureJsConsumer();\n",
    );
    writeFileSync(join(fixtureDir, 'ordinary.ts'), "export default 'export default new NotASingleton()';\n");
    execFileSync(process.execPath, ['build.mjs', outputDir], { cwd: projectDir, timeout: 30_000 });
  }, 30_000);

  afterAll(() => {
    if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
    rmSync(outputDir, { recursive: true, force: true });
  });

  it('automatically shares new singleton exports and ignores matching text in strings', () => {
    const fixtureOutputDir = join(outputDir, relative(sourceDir, fixtureDir));
    const singleton = require(join(fixtureOutputDir, 'singleton.js')).default;
    const consumer = require(join(fixtureOutputDir, 'consumer.js')).default;

    expect(consumer.singleton).toBe(singleton);
    expect(existsSync(join(fixtureOutputDir, 'ordinary.js'))).toBe(false);
  });

  it('shares the same singleton when imported with a .js extension', () => {
    const fixtureOutputDir = join(outputDir, relative(sourceDir, fixtureDir));
    const singleton = require(join(fixtureOutputDir, 'singleton.js')).default;
    const consumer = require(join(fixtureOutputDir, 'js-consumer.js')).default;

    expect(consumer.singleton).toBe(singleton);
  });

  it.each([
    ['both credentials', 'key', 'secret', true],
    ['no credentials', '', '', false],
    ['only a key', 'key', '', false],
    ['only a secret', '', 'secret', false],
  ])('starts with shared exchange clients and initializes Alpaca when configured (%s)', (_name, key, secret, hasCredentials) => {
    execFileSync(
      process.execPath,
      [
        '-e',
        `
      const assert = require('node:assert/strict');
      const moduleClass = require('node:module');
      const path = require('node:path');
      const mongoose = require('mongoose');
      const express = require('express');
      const axios = require('axios');
      const calendars = [];
      axios.get = async (url) => {
        const calendar = [{ core_start: '2026-12-18T09:30:00-05:00', core_end: '2026-12-18T16:00:00-05:00' }];
        calendars.push(url.split('/').pop());
        return { data: { calendar }, headers: {} };
      };
      const output = ${JSON.stringify(outputDir)};
      let connections = 0, registrations = 0, listens = 0, stockSplitChecks = 0;
      const model = mongoose.model.bind(mongoose);
      mongoose.connect = async () => { connections++; return mongoose; };
      mongoose.Model.createIndexes = async () => {};
      mongoose.model = (...args) => {
        if (args.length > 1) registrations++;
        return model(...args);
      };
      express.application.listen = (...args) => {
        assert.deepEqual(calendars, ${hasCredentials} ? ['NASDAQ', 'IEX'] : []);
        assert.equal(stockSplitChecks, ${hasCredentials} ? 1 : 0);
        listens++;
        queueMicrotask(args.at(-1));
        return { address: () => ({ address: '127.0.0.1', port: 0 }) };
      };
      require(path.join(output, 'utils/clock.js')).default.syncWithInternetTime = async () => {};
      const database = require(path.join(output, 'data/database.js')).default;
      database.readHadStockSplitCleanup = async () => { stockSplitChecks++; return true; };
      database.runMigrations = async () => {};
      const clients = {
        binance: require(path.join(output, 'exchanges/binance.js')),
        alpaca: require(path.join(output, 'exchanges/alpaca.js')),
        kucoin: require(path.join(output, 'exchanges/kucoin.js')),
      };
      const imports = new Set();
      const load = moduleClass._load;
      moduleClass._load = function(name, parent, ...args) {
        const result = load.call(this, name, parent, ...args);
        for (const exchange of Object.keys(clients)) {
          if (result === clients[exchange] && parent?.filename.startsWith(output)) {
            imports.add(path.relative(output, parent.filename).replaceAll('\\\\', '/') + ':' + exchange);
          }
        }
        return result;
      };
      require(path.join(output, 'app.js'));
      setImmediate(() => {
        assert.equal(connections, 1);
        assert.equal(registrations, 10);
        assert.equal(listens, 1);
        for (const exchange of Object.keys(clients)) {
          assert.ok(imports.has('app.js:' + exchange), 'app must share ' + exchange);
          assert.ok(imports.has('backtesting/live/live.js:' + exchange), 'live must share ' + exchange);
        }
      });
    `,
      ],
      { cwd: projectDir, timeout: 10_000, env: { ...process.env, alpaca_api_key: key, alpaca_api_secret: secret } },
    );
  });

  it('loads every discovered strategy with its original class name', () => {
    execFileSync(
      process.execPath,
      [
        '-e',
        `
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      const path = require('node:path');
      const output = path.join(${JSON.stringify(outputDir)}, 'strategies');
      const entries = fs.readdirSync('src/strategies', { recursive: true });
      const files = entries.filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'));
      assert.ok(files.length > 0);
      for (const file of files) {
        const filename = path.join(output, file.replace(/\\.ts$/, '.js'));
        const strategyClass = require(filename).default;
        assert.equal(typeof strategyClass, 'function');
        assert.ok(strategyClass.name);
      }
      assert.equal(require(path.join(output, 'trend-line.js')).default.name, 'TrendLineBreakthrough');
    `,
      ],
      { cwd: projectDir, timeout: 10_000 },
    );
  });

  it('runs the bundled live worker with a dynamically loaded strategy and requests missing bars', async () => {
    const openTime = Math.floor(Date.now() / 60_000) * 60_000 - 180_000;
    const encodeCompletedBars = (openTimes) => encodeBars(createBars(openTimes.map((time) => createBarRow(time, 100))));
    const { port1: barsPort, port2: workerBarsPort } = new MessageChannel();

    const worker = new Worker(join(outputDir, 'backtesting/live/worker.js'), {
      workerData: {
        encodedBars: encodeCompletedBars([openTime]),
        strategyParams: { size: 1 },
        strategyModulePath: join(outputDir, 'strategies/example.js'),
        commission: 0,
        barsPort: workerBarsPort,
      },
      transferList: [workerBarsPort],
    });

    barsPort.on('message', (startTime) => barsPort.postMessage(encodeCompletedBars([startTime, startTime + 60_000])));

    try {
      await waitForWorkerMessage(worker, () => true);
      const time = Date.now();
      worker.postMessage({ price: 101, time });
      const changedBars = decodeBars(await waitForWorkerMessage(worker, (message) => message !== undefined));

      expect(changedBars.closePrices.at(changedBars.index)).toBe(101);
      expect(getOpenTimes(changedBars)).toEqual([openTime + 60_000, openTime + 120_000, time - (time % 60_000)]);
    } finally {
      barsPort.close();
      await worker.terminate();
    }
  });

  it('backtests every ticker in the bundled backtest pool and returns the results in the order of the tickers', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const tickers = ['A', 'B', 'C'].map((symbol, i) => createTicker(symbol, 1000 * (3 - i)));
    const backtestPool = new BacktestPool(tickers, join(outputDir, 'strategies/example.js'), 0, false);
    const progress = recordProgress(backtestPool);

    const sentBytes = await collectSentBytes(backtestPool);
    const sentTickers = decodeTickers(sentBytes);

    expect(sentTickers.map((bars) => [bars.symbol, bars.lengthAtIndex])).toEqual([
      ['A', 3000],
      ['B', 2000],
      ['C', 1000],
    ]);
    expect(getRows(sentTickers[0])).toEqual(getRows(tickers[0]));
    expect(progress[0]).toBe(0);
    expect(progress.slice(-2)).toEqual([99, 100]);
    expect(await collectSentBytes(backtestPool)).toEqual(sentBytes);
  });

  it('finds the file with the tick patterns next to the bundled module', () => {
    const { getTickPatterns } = require(join(outputDir, 'backtesting/tick-simulation/tick-patterns.js'));
    expect(Object.keys(getTickPatterns('1h'))).toHaveLength(525);
  });

  it('simulates the ticks of every ticker in the auto params trials and in the final backtest', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const { getTickPatterns } = require(join(outputDir, 'backtesting/tick-simulation/tick-patterns.js'));
    const strategyPath = join(outputDir, 'strategy-that-buys-after-a-fall.js');

    writeFileSync(
      strategyPath,
      `exports.default = class {
        stepSetSignals(bars, state, { maxPrice }) {
          const price = bars.closePrices.at(bars.index);
          if (state.isEntered || price > maxPrice) return;
          bars.addSignal({ signal: 'BUY', size: 1, price });
          state.isEntered = true;
        }
      };`,
    );

    const firstBars = [
      { open: 100, high: 100, low: 95, close: 97 },
      { open: 100, high: 101, low: 95.5, close: 97.5 },
    ];

    const tickers = firstBars.map((prices) =>
      createBars([{ ...createBarRow(0, 100), prices }, createBarRow(60_000, 98), createBarRow(120_000, 99)]),
    );
    const backtestPool = new BacktestPool(tickers, strategyPath, 0, false, true);
    const progress = recordProgress(backtestPool);
    const sentTickers = decodeTickers(await collectSentBytes(backtestPool, { maxPrice: { min: 98, max: 100, step: 2 } }));
    const entryPrices = sentTickers.map((bars) => bars.getSignals(0).map(({ price }) => price));
    expect(entryPrices).toEqual(tickers.map((bars) => [getTickPrices(bars, 0, getTickPatterns('1m')).find((price) => price <= 98)]));
    expect(progress.map(Math.round)).toEqual([0, 17, 33, 50, 67, 83, 99, 100]);
  });

  it('uses one progress bar for both auto params trials and the final backtest with the winning params', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const tickers = [createTicker('A', 10), createTicker('B', 10)];
    const backtestPool = new BacktestPool(tickers, join(outputDir, 'strategies/example.js'), 0, false);
    const progress = recordProgress(backtestPool);

    const sentTickers = decodeTickers(await collectSentBytes(backtestPool, { size: { min: 2, max: 3, step: 1 } }));
    expect(sentTickers.map((bars) => bars.getSignals(0)[0].size)).toEqual([3, 3]);
    expect(progress.map(Math.round)).toEqual([0, 17, 33, 50, 67, 83, 99, 100]);
  });

  it.each([
    { includeTradingCosts: false, bestBarsPerEntry: 1 },
    { includeTradingCosts: true, bestBarsPerEntry: 10 },
  ])('picks the auto params by the profit with trading costs only if they are included (%j)', async (testCase) => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const strategyPath = join(outputDir, 'strategy-with-many-or-few-trades.js');
    const COMMISSION = 0.05;

    writeFileSync(
      strategyPath,
      `exports.default = class {
        stepSetSignals(bars, state, { barsPerEntry }) {
          if (bars.index % barsPerEntry !== 0) return;
          const isPriceRising = Math.sin((bars.index + 1) / 10) >= Math.sin(bars.index / 10);
          const positionExitTrigger = { tpSl: { takeProfit: 0.001, stopLoss: 0.5 } };
          bars.addSignal({ signal: isPriceRising ? 'BUY' : 'SELL', size: 1, price: bars.closePrices.at(bars.index), positionExitTrigger });
        }
      };`,
    );

    const backtestPool = new BacktestPool([createTicker('A', 200)], strategyPath, COMMISSION, testCase.includeTradingCosts);
    const [sentTicker] = decodeTickers(await collectSentBytes(backtestPool, { barsPerEntry: { min: 1, max: 10, step: 9 } }));
    expect(sentTicker.getSignals(1).length > 0 && sentTicker.getSignals(3).length > 0 ? 1 : 10).toBe(testCase.bestBarsPerEntry);
  });

  it('sends the first ticker while the next is still running and stops if sending fails', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const tickers = [createTicker('A', 10), createTicker('B', 100_000)];
    const backtestPool = new BacktestPool(tickers, join(outputDir, 'strategies/example.js'), 0, false);
    const progress = recordProgress(backtestPool);

    const output = {
      write() {
        expect(progress.at(-1)).toBeLessThan(99);
        throw new Error('Failed to send bars');
      },
    };

    await expect(backtestPool.runBacktests({ size: 1 }, output)).rejects.toThrow('Failed to send bars');
    expect(progress.at(-1)).toBe(100);
  });

  it.each([false, true])('waits for the output to drain before sending the next ticker (stop = %s)', async (stop) => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const executionContext = require(join(outputDir, 'execution-context.js')).default;
    const controller = new AbortController();
    const tickers = [createTicker('A', 10), createTicker('B', 10)];
    const pool = new BacktestPool(tickers, join(outputDir, 'strategies/example.js'), 0, false);
    const progress = recordProgress(pool);
    const output = new PassThrough({ highWaterMark: 1 });
    const running = executionContext.run(controller.signal, () => pool.runBacktests({ size: 1 }, output));
    await once(output, 'readable');
    expect(output.listenerCount('drain')).toBe(1);

    if (stop) {
      controller.abort();
      await expect(running).rejects.toMatchObject({ name: 'AbortError' });
      expect((await readTicker(output)).symbol).toBe('A');
      expect(output.read()).toBeNull();
    } else {
      expect((await readTicker(output)).symbol).toBe('A');
      expect((await readTicker(output)).symbol).toBe('B');
      await running;
    }

    expect(output.listenerCount('drain')).toBe(0);
    expect(progress.at(-1)).toBe(100);
  });

  it('stops the bundled backtest pool when the client disconnects', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const executionContext = require(join(outputDir, 'execution-context.js')).default;
    const abortController = new AbortController();
    const backtestPool = new BacktestPool([createTicker('A', 100_000)], join(outputDir, 'strategies/example.js'), 0, false);

    backtestPool.logProgress = (percent) => {
      if (percent > 0 && percent < 100) abortController.abort();
    };

    const backtest = executionContext.run(abortController.signal, () => collectSentBytes(backtestPool));
    await expect(backtest).rejects.toMatchObject({ name: 'AbortError' });
    const nextBacktestPool = new BacktestPool([createTicker('B', 10)], join(outputDir, 'strategies/example.js'), 0, false);
    expect(decodeTickers(await collectSentBytes(nextBacktestPool))).toHaveLength(1);
  });

  it('fails with the error of a worker in the bundled backtest pool', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const backtestPool = new BacktestPool([createTicker('A', 10)], join(outputDir, 'strategies/missing.js'), 0, false);

    await expect(collectSentBytes(backtestPool)).rejects.toThrow('Cannot find module');
  });

  it.each([
    ['throws', "throw new Error('strategy failed')", 'strategy failed'],
    ['exits', 'process.exit(3)', 'Worker exited with code 3'],
  ])('fails when a strategy %s during a backtest', async (name, statement, expectedError) => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const strategyPath = join(outputDir, `strategy-that-${name}.js`);
    writeFileSync(strategyPath, `exports.default = class { stepSetSignals() { ${statement}; } };`);
    const backtestPool = new BacktestPool([createTicker('A', 10)], strategyPath, 0, false);

    await expect(collectSentBytes(backtestPool)).rejects.toThrow(expectedError);
  });

  it('leaves no worker running after a backtest', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const backtestPool = new BacktestPool(
      [createTicker('A', 10), createTicker('B', 10)],
      join(outputDir, 'strategies/example.js'),
      0,
      false,
    );
    const postMessage = require('@jest/globals').jest.spyOn(Worker.prototype, 'postMessage');
    await collectSentBytes(backtestPool);
    const workers = [...new Set(postMessage.mock.contexts)];
    postMessage.mockRestore();
    const STOPPED_THREAD_ID = -1;

    expect(workers.length).toBeGreaterThan(0);
    expect(workers.map((worker) => worker.threadId)).toEqual(workers.map(() => STOPPED_THREAD_ID));
  });

  it('clears progress if a worker fails during auto params', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const backtestPool = new BacktestPool([createTicker('A', 10)], join(outputDir, 'strategies/missing.js'), 0, false);
    const progress = recordProgress(backtestPool);
    const output = new PassThrough();

    await expect(backtestPool.runBacktests(undefined, output, { size: { min: 1, max: 2, step: 1 } })).rejects.toThrow('Cannot find module');
    expect(progress).toEqual([0, 100]);
    expect(output.read()).toBeNull();
  });
});

function recordProgress(backtestPool) {
  const progress = [];
  backtestPool.logProgress = (percent) => progress.push(percent);
  return progress;
}

async function collectSentBytes(backtestPool, autoParamsRanges) {
  const chunks = [];
  const output = new PassThrough();
  output.on('data', (chunk) => chunks.push(chunk));
  const params = autoParamsRanges ? undefined : { size: 1 };
  await backtestPool.runBacktests(params, output, autoParamsRanges);
  return Buffer.concat(chunks);
}

function decodeTickers(sentBytes) {
  const tickers = [];
  let position = 0;

  while (position < sentBytes.length) {
    const header = sentBytes.subarray(position, position + FRAME_HEADER_BYTES);
    const contentStart = position + FRAME_HEADER_BYTES;
    position = contentStart + getFrameContentLength(header);
    expect(getFrameType(header)).toBe(FrameType.Bars);
    tickers.push(decodeBars(sentBytes.subarray(contentStart, position)));
  }

  return tickers;
}

async function readTicker(output) {
  const header = await readBytes(output, FRAME_HEADER_BYTES);
  return decodeBars(await readBytes(output, getFrameContentLength(header)));
}

async function readBytes(output, byteCount) {
  let bytes = output.read(byteCount);

  while (!bytes) {
    await once(output, 'readable');
    bytes = output.read(byteCount);
  }

  return bytes;
}

function createTicker(symbol, barCount) {
  const rows = Array.from({ length: barCount }, (_, i) => {
    const price = 100 + Math.sin(i / 10) * 10;
    const prices = { open: price, close: price + 1, high: price + 2, low: price - 2 };
    return { openTime: i * 60_000, prices, volume: 10, tradeCount: 5, fundingRate: 0 };
  });

  return createBars(rows, { exchange: 'BINANCE', symbol });
}

function waitForWorkerMessage(worker, isExpectedMessage) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Bundled worker did not respond')), 3000);
    const onError = (error) => finish(error);
    const onExit = (code) => finish(new Error('Bundled worker exited before responding: ' + code));

    const onMessage = (message) => {
      if (isExpectedMessage(message)) finish(undefined, message);
    };

    function finish(error, message) {
      clearTimeout(timeout);
      worker.off('error', onError);
      worker.off('exit', onExit);
      worker.off('message', onMessage);

      if (error) {
        reject(error);
      } else {
        resolve(message);
      }
    }

    worker.once('error', onError);
    worker.once('exit', onExit);
    worker.on('message', onMessage);
  });
}
