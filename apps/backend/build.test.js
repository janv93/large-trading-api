const { afterAll, beforeAll, describe, expect, it } = require('@jest/globals');
const { execFileSync } = require('node:child_process');
const { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');
const { MessageChannel, Worker } = require('node:worker_threads');

const outputDir = resolve(__dirname, '../../dist/apps/backend-test');
const sourceDir = join(__dirname, 'src');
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
    execFileSync(process.execPath, ['build.mjs', outputDir], { cwd: __dirname, timeout: 30_000 });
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

  it('starts with one database and shared exchange clients without contacting live services', () => {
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
      const output = ${JSON.stringify(outputDir)};
      let connections = 0, registrations = 0, listens = 0;
      const model = mongoose.model.bind(mongoose);
      mongoose.connect = async () => { connections++; return mongoose; };
      mongoose.Model.createIndexes = async () => {};
      mongoose.model = (...args) => {
        if (args.length > 1) registrations++;
        return model(...args);
      };
      express.application.listen = (...args) => {
        listens++;
        queueMicrotask(args.at(-1));
        return { address: () => ({ address: '127.0.0.1', port: 0 }) };
      };
      require(path.join(output, 'clock.js')).default.syncWithInternetTime = async () => {};
      const database = require(path.join(output, 'data/database.js')).default;
      database.deleteOutdatedBars = async () => undefined;
      database.readHadStockSplitCleanup = async () => true;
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
        assert.equal(registrations, 8);
        assert.equal(listens, 1);
        for (const exchange of Object.keys(clients)) {
          assert.ok(imports.has('app.js:' + exchange), 'app must share ' + exchange);
          assert.ok(imports.has('backtesting/live/live.js:' + exchange), 'live must share ' + exchange);
        }
      });
    `,
      ],
      { cwd: __dirname, timeout: 10_000 },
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
      const files = entries.filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('.d.ts'));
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
      { cwd: __dirname, timeout: 10_000 },
    );
  });

  it('runs the bundled live worker with a dynamically loaded strategy and requests missing bars', async () => {
    const openTime = Math.floor(Date.now() / 60_000) * 60_000 - 180_000;
    const createBar = (open) => ({ ...createHistoricalBar(), times: { open } });
    const { port1: barsPort, port2: workerBarsPort } = new MessageChannel();

    const worker = new Worker(join(outputDir, 'backtesting/live/worker.js'), {
      workerData: {
        bars: [createBar(openTime)],
        strategyParams: { size: 1 },
        strategyModulePath: join(outputDir, 'strategies/example.js'),
        commission: 0,
        barsPort: workerBarsPort,
      },
      transferList: [workerBarsPort],
    });

    barsPort.on('message', (startTime) => barsPort.postMessage([createBar(startTime), createBar(startTime + 60_000)]));

    try {
      await waitForWorkerMessage(worker, () => true);
      const time = Date.now();
      worker.postMessage({ price: 101, time });
      const changedBars = await waitForWorkerMessage(worker, (message) => message.at(-1).prices.close === 101);

      expect(changedBars.map((b) => b.times.open)).toEqual([openTime + 60_000, openTime + 120_000, time - (time % 60_000)]);
    } finally {
      barsPort.close();
      await worker.terminate();
    }
  });

  it('backtests every ticker in the bundled backtest pool and returns the results in the order of the tickers', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const tickers = ['A', 'B', 'C'].map((symbol, i) => createTicker(symbol, 1000 * (3 - i)));
    let reportedSteps = 0;
    const backtestPool = new BacktestPool(tickers, join(outputDir, 'strategies/example.js'), 0, (steps) => (reportedSteps += steps));

    const barsLines = await Array.fromAsync(backtestPool.serializeBacktests({ size: 1 }));
    const sentTickers = barsLines.map((barsLine) => JSON.parse(new TextDecoder().decode(barsLine)));
    const tickerMetrics = await backtestPool.calcTickerMetrics([{ size: 1 }, { size: 2 }]);

    expect(sentTickers.map((bars) => [bars[0].symbol, bars.length])).toEqual([
      ['A', 3000],
      ['B', 2000],
      ['C', 1000],
    ]);
    expect({ ...sentTickers[0][2999], backtest: undefined }).toEqual({ ...tickers[0][2999], backtest: undefined });
    expect(tickerMetrics.map((paramsMetrics) => paramsMetrics.length)).toEqual([3, 3]);
    expect(reportedSteps).toBe(3 * 2 * 6000);
    expect(await Array.fromAsync(backtestPool.serializeBacktests({ size: 1 }))).toEqual(barsLines);
  });

  it('returns every ticker of the bundled backtest pool as soon as it and the ones before it are done', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    let reportedSteps = 0;
    const tickers = [createTicker('A', 10), createTicker('B', 100_000)];
    const backtestPool = new BacktestPool(tickers, join(outputDir, 'strategies/example.js'), 0, (steps) => (reportedSteps += steps));
    const barsLines = backtestPool.serializeBacktests({ size: 1 });

    await barsLines.next();
    const stepsAtFirstTicker = reportedSteps;
    await barsLines.return();
    expect(stepsAtFirstTicker).toBeLessThan(2 * 100_010);
  });

  it('stops the bundled backtest pool when the client disconnects', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const clientDisconnect = require(join(outputDir, 'client-disconnect.js')).default;
    const abortController = new AbortController();
    const backtestPool = new BacktestPool([createTicker('A', 100_000)], join(outputDir, 'strategies/example.js'), 0, () =>
      abortController.abort(),
    );

    const backtest = clientDisconnect.run(abortController.signal, () => Array.fromAsync(backtestPool.serializeBacktests({ size: 1 })));
    await expect(backtest).rejects.toMatchObject({ name: 'AbortError' });
    const nextBacktestPool = new BacktestPool([createTicker('B', 10)], join(outputDir, 'strategies/example.js'), 0, () => undefined);
    expect(await Array.fromAsync(nextBacktestPool.serializeBacktests({ size: 1 }))).toHaveLength(1);
  });

  it('fails with the error of a worker in the bundled backtest pool', async () => {
    const BacktestPool = require(join(outputDir, 'backtesting/backtest-pool/backtest-pool.js')).default;
    const backtestPool = new BacktestPool([createTicker('A', 10)], join(outputDir, 'strategies/missing.js'), 0, () => undefined);

    await expect(Array.fromAsync(backtestPool.serializeBacktests({ size: 1 }))).rejects.toThrow('Cannot find module');
  });
});

function createHistoricalBar() {
  return {
    symbol: 'BENCH',
    exchange: 'BINANCE',
    timeframe: '1m',
    times: { open: Date.now() - 60_000 },
    prices: { open: 100, high: 100, low: 100, close: 100 },
    volume: 0,
    fundingRate: 0,
    backtest: { signals: [] },
  };
}

function createTicker(symbol, barCount) {
  return Array.from({ length: barCount }, (_, i) => {
    const price = 100 + Math.sin(i / 10) * 10;

    return {
      symbol,
      exchange: 'BINANCE',
      timeframe: '1m',
      times: { open: i * 60_000 },
      prices: { open: price, close: price + 1, high: price + 2, low: price - 2 },
      volume: 10,
      numberOfTrades: 5,
      fundingRate: 0,
      backtest: { signals: [] },
    };
  });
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
