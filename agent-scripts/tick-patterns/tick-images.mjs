import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { importAppModule, TICK_SIMULATION_FOLDER } from './app-modules.mjs';
import { createRealBars } from './bar-patterns.mjs';
import { HISTORY_SOURCES } from './history-sources.mjs';
import { createImage } from './image-drawing.mjs';

const { getBarType } = await importAppModule(TICK_SIMULATION_FOLDER, 'bar-type.ts');

const IMAGE_FOLDER = path.resolve(import.meta.dirname, '../../.github/images/ticks');
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const temporaryFolder = mkdtempSync(path.join(tmpdir(), 'tick-images-'));
const requestedTimeframes = process.argv.slice(2);

async function saveImagesOfSource({ smallBarsPerBarOfTimeframes, startDistance, coins, getSmallBarsOfPeriods }) {
  const timeframes = Object.keys(smallBarsPerBarOfTimeframes).filter(isRequested);
  if (timeframes.length === 0) return;
  const exampleBars = Object.fromEntries(timeframes.map((timeframe) => [timeframe, {}]));

  for (const coin of coins) {
    for (const smallBars of await getSmallBarsOfPeriods(coin)) {
      for (const timeframe of timeframes) {
        const realBars = createRealBars(smallBars, timeframe, smallBarsPerBarOfTimeframes[timeframe], startDistance);
        updateExampleBars(exampleBars[timeframe], coin, realBars);
      }
    }
  }

  for (const timeframe of timeframes) await saveImage(timeframe, exampleBars[timeframe]);
}

function isRequested(timeframe) {
  return requestedTimeframes.length === 0 || requestedTimeframes.includes(timeframe);
}

function updateExampleBars(exampleBars, coin, realBars) {
  for (const { bars, i, group } of realBars) {
    const barType = getBarType(bars, i);
    const fittingBarCount = (exampleBars[barType]?.fittingBarCount ?? 0) + 1;
    const isPicked = Math.random() < 1 / fittingBarCount;
    exampleBars[barType] = isPicked ? { coin, bars, i, group, fittingBarCount } : { ...exampleBars[barType], fittingBarCount };
  }
}

async function saveImage(timeframe, exampleBars) {
  const COLOR_COUNT = 16;
  const imagePath = path.join(IMAGE_FOLDER, `${timeframe.replace('M', 'month')}.png`);
  const screenshotPath = takeScreenshot(createImage(timeframe, exampleBars));
  await sharp(screenshotPath).png({ colours: COLOR_COUNT, dither: 0 }).toFile(imagePath);
  console.log(`Saved ${imagePath}`);
}

function takeScreenshot({ svg, width, height }) {
  const svgPath = path.join(temporaryFolder, 'image.svg');
  const screenshotPath = path.join(temporaryFolder, 'screenshot.png');
  writeFileSync(svgPath, svg);

  const edgeArguments = [
    '--headless=new',
    `--user-data-dir=${path.join(temporaryFolder, 'edge-profile')}`,
    '--no-first-run',
    '--disable-sync',
    '--disable-extensions',
    '--hide-scrollbars',
    `--window-size=${width},${height}`,
    `--screenshot=${screenshotPath}`,
  ];
  execFileSync(EDGE_PATH, [...edgeArguments, pathToFileURL(svgPath).href], { stdio: 'ignore' });
  return screenshotPath;
}

mkdirSync(IMAGE_FOLDER, { recursive: true });
for (const source of HISTORY_SOURCES) await saveImagesOfSource(source);
rmSync(temporaryFolder, { recursive: true, force: true });
