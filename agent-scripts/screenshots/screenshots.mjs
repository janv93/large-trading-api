import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const repositoryRoot = path.resolve(import.meta.dirname, '..', '..');
const outputDirectory = path.join(repositoryRoot, '.github', 'images');
const pageActionsScript = readFileSync(path.join(import.meta.dirname, 'page-actions.js'), 'utf8');
const BACKEND_URL = 'http://127.0.0.1:3000';
const FRONTEND_URL = 'http://localhost:4200';
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const VIEWPORT = { width: 1600, height: 900, deviceScaleFactor: 1.6, mobile: false };
const SERVER_START_TIMEOUT_MS = 300_000;
const BACKTEST_TIMEOUT_MS = 300_000;

const servers = [
  { name: 'backend', url: BACKEND_URL, command: 'npm start', directory: path.join(repositoryRoot, 'apps', 'backend') },
  { name: 'frontend', url: FRONTEND_URL, command: 'npx nx serve frontend', directory: repositoryRoot },
];

const SCREENSHOTS = [
  {
    fileName: 'single.png',
    chartConfig: {
      strategy: 'trendLineBreakthrough',
      timeframe: '1h',
      barCountInThousands: 1,
      autoParams: false,
      live: false,
      autoSymbols: false,
      symbols: [{ exchange: 'BINANCE', symbol: 'BTCUSDT' }],
    },
    displayOptions: { 'trading costs': false, 'position size': true, charting: true, indicators: false },
    hoverAction: 'getTrendLineHoverPoint',
    hoverArguments: [],
  },
  {
    fileName: 'multi.png',
    chartConfig: {
      strategy: 'ema',
      timeframe: '1h',
      barCountInThousands: 2,
      autoParams: false,
      live: false,
      autoSymbols: false,
      symbols: [
        { exchange: 'ALPACA', symbol: 'SPY' },
        { exchange: 'ALPACA', symbol: 'AAPL' },
        { exchange: 'ALPACA', symbol: 'NVDA' },
        { exchange: 'BINANCE', symbol: 'BTCUSDT' },
        { exchange: 'BINANCE', symbol: 'ETHUSDT' },
        { exchange: 'BINANCE', symbol: 'SOLUSDT' },
      ],
    },
    displayOptions: { 'trading costs': false, 'position size': false, charting: true, indicators: true },
    hoverAction: 'getTradeHoverPoint',
    hoverArguments: [1, 70],
  },
];

class CdpConnection {
  nextMessageId = 1;
  pendingRequests = new Map();

  constructor(socket) {
    this.socket = socket;
    socket.addEventListener('message', (event) => this.resolveResponse(JSON.parse(event.data)));
    socket.addEventListener('close', () => this.rejectPendingRequests());
  }

  static async open(url) {
    const socket = new WebSocket(url);

    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });

    return new CdpConnection(socket);
  }

  send(method, params = {}) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`Edge closed the connection before ${method}`));
    const id = this.nextMessageId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pendingRequests.set(id, { method, resolve, reject }));
  }

  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  }

  close() {
    this.socket.close();
  }

  resolveResponse(message) {
    const pendingRequest = this.pendingRequests.get(message.id);
    if (!pendingRequest) return;
    this.pendingRequests.delete(message.id);

    if (message.error) {
      pendingRequest.reject(new Error(`${message.error.message} ${message.error.data ?? ''}`));
    } else {
      pendingRequest.resolve(message.result);
    }
  }

  rejectPendingRequests() {
    this.pendingRequests.forEach((pendingRequest) =>
      pendingRequest.reject(new Error(`Edge closed the connection during ${pendingRequest.method}`)),
    );
    this.pendingRequests.clear();
  }
}

const startedProcesses = [];
let profileDirectory;
let browserConnection;
let cdpConnection;

process.on('SIGINT', () => exitAfterCleanUp(130));
process.on('SIGTERM', () => exitAfterCleanUp(143));

try {
  await takeScreenshots();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await cleanUp();
}

async function takeScreenshots() {
  for (const server of servers) await ensureServerRunning(server);
  cdpConnection = await openEdgePage();
  await cdpConnection.send('Emulation.setDeviceMetricsOverride', VIEWPORT);
  mkdirSync(outputDirectory, { recursive: true });
  for (const screenshot of SCREENSHOTS) await takeScreenshot(screenshot);
}

async function takeScreenshot(screenshot) {
  console.log(`Taking ${screenshot.fileName}`);
  await cdpConnection.send('Page.navigate', { url: FRONTEND_URL });
  await waitUntil(() => cdpConnection.evaluate(getAppReadyExpression()).catch(() => false), 60_000, 'The frontend did not load');
  await cdpConnection.evaluate(pageActionsScript);
  await callPageAction('runBacktest', screenshot.chartConfig, BACKTEST_TIMEOUT_MS);
  await callPageAction('setDisplayOptions', screenshot.displayOptions);
  const hoverPoint = await callPageAction(screenshot.hoverAction, ...screenshot.hoverArguments);
  await cdpConnection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x, y: hoverPoint.y });
  await callPageAction('waitForFrames', 5);
  const { data } = await cdpConnection.send('Page.captureScreenshot', { format: 'png' });
  const filePath = path.join(outputDirectory, screenshot.fileName);
  writeFileSync(filePath, Buffer.from(data, 'base64'));
  console.log(`Saved ${filePath}`);
}

function callPageAction(actionName, ...actionArguments) {
  const argumentList = actionArguments.map((actionArgument) => JSON.stringify(actionArgument)).join(', ');
  return cdpConnection.evaluate(`screenshotPage.${actionName}(${argumentList})`);
}

function getAppReadyExpression() {
  return `Boolean(window.ng && document.querySelector('chart-config') && ng.getComponent(document.querySelector('chart-config'))?.strategyDefinitions().length)`;
}

async function ensureServerRunning(server) {
  if (await isServing(server.url)) {
    console.log(`Using the running ${server.name} at ${server.url}`);
    return;
  }

  const logPath = path.join(tmpdir(), `screenshots-${server.name}.log`);
  const logFile = openSync(logPath, 'w');
  console.log(`Starting the ${server.name}, log: ${logPath}`);
  const serverOptions = { cwd: server.directory, shell: true, stdio: ['ignore', logFile, logFile], windowsHide: true };
  startedProcesses.push(spawn(server.command, serverOptions));
  await waitUntil(() => isServing(server.url), SERVER_START_TIMEOUT_MS, `The ${server.name} did not start, see ${logPath}`);
}

async function isServing(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

async function openEdgePage() {
  profileDirectory = mkdtempSync(path.join(tmpdir(), 'screenshots-edge-'));
  const edgeArguments = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDirectory}`,
    '--no-first-run',
    '--disable-sync',
    '--disable-extensions',
  ];
  startedProcesses.push(spawn(EDGE_PATH, [...edgeArguments, 'about:blank'], { stdio: 'ignore' }));
  const browserUrl = await waitUntil(readBrowserUrl, 30_000, 'Edge did not open its debugging port');
  browserConnection = await CdpConnection.open(browserUrl);
  const pageTarget = await waitUntil(fetchPageTarget, 30_000, 'Edge did not open a page');
  return CdpConnection.open(new URL(`/devtools/page/${pageTarget.targetId}`, browserUrl));
}

function readBrowserUrl() {
  try {
    const [port, browserPath] = readFileSync(path.join(profileDirectory, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
    if (port && browserPath) return `ws://127.0.0.1:${port}${browserPath}`;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

async function fetchPageTarget() {
  const { targetInfos } = await browserConnection.send('Target.getTargets');
  return targetInfos.find((target) => target.type === 'page');
}

async function waitUntil(getResult, timeoutMs, timeoutMessage) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const result = await getResult();
    if (result) return result;
    await sleep(250);
  }

  throw new Error(timeoutMessage);
}

async function cleanUp() {
  cdpConnection?.close();

  if (browserConnection) {
    await browserConnection.send('Browser.close').catch(() => undefined);
    browserConnection.close();
  }

  startedProcesses.forEach((startedProcess) => {
    if (startedProcess.exitCode === null) spawnSync('taskkill', ['/T', '/F', '/PID', String(startedProcess.pid)], { stdio: 'ignore' });
  });

  if (profileDirectory) await waitUntil(() => hasRemovedDirectory(profileDirectory), 10_000, `Could not remove ${profileDirectory}`);
}

function hasRemovedDirectory(directory) {
  try {
    rmSync(directory, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

async function exitAfterCleanUp(exitCode) {
  await cleanUp();
  process.exit(exitCode);
}
