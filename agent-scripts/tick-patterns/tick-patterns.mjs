import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { importAppModule, TICK_SIMULATION_FOLDER } from './app-modules.mjs';
import { createBarPatterns } from './bar-patterns.mjs';
import { HISTORY_SOURCES } from './history-sources.mjs';

const { BAR_TYPES, getNextSmallerBarType } = await importAppModule(TICK_SIMULATION_FOLDER, 'bar-type.ts');

const OUTPUT_PATH = path.join(TICK_SIMULATION_FOLDER, 'tick-patterns.json.gz');
const MIN_PATTERNS_PER_BAR_TYPE = 10;
const MAX_PATTERNS_PER_BAR_TYPE = 50;

async function createPatternsFromHistory({ smallBarsPerBarOfTimeframes, startDistance, coins, getSmallBarsOfPeriods }) {
  const patterns = [];

  for (const coin of coins) {
    for (const smallBars of await getSmallBarsOfPeriods(coin)) {
      for (const [timeframe, smallBarsPerBar] of Object.entries(smallBarsPerBarOfTimeframes)) {
        patterns.push(createBarPatterns(smallBars, timeframe, smallBarsPerBar, startDistance));
      }
    }
  }

  return patterns.flat();
}

function createTickPatterns(patterns) {
  const tickPatterns = {};

  for (const { timeframe, barType, tickPercents } of patterns) {
    tickPatterns[timeframe] ??= {};
    tickPatterns[timeframe][barType] ??= [];
    tickPatterns[timeframe][barType].push(tickPercents);
  }

  for (const patternsByBarType of Object.values(tickPatterns)) {
    for (const barType of BAR_TYPES) patternsByBarType[barType] = getPatternsOfBarType(patternsByBarType, barType);
  }

  return tickPatterns;
}

function getPatternsOfBarType(patternsByBarType, barType) {
  const patterns = getEvenlySpreadPatterns(patternsByBarType[barType] ?? [], MAX_PATTERNS_PER_BAR_TYPE);
  if (patterns.length >= MIN_PATTERNS_PER_BAR_TYPE) return patterns;

  const patternsOfSmallerBars = patternsByBarType[getNextSmallerBarType(barType)];
  return [...patterns, ...getEvenlySpreadPatterns(patternsOfSmallerBars, MIN_PATTERNS_PER_BAR_TYPE - patterns.length)];
}

function getEvenlySpreadPatterns(patterns, maxCount) {
  const count = Math.min(patterns.length, maxCount);
  return Array.from({ length: count }, (_value, i) => patterns[Math.floor((i * patterns.length) / count)]);
}

const tickPatterns = {};
for (const source of HISTORY_SOURCES) Object.assign(tickPatterns, createTickPatterns(await createPatternsFromHistory(source)));
writeFileSync(OUTPUT_PATH, gzipSync(JSON.stringify(tickPatterns), { level: 9 }));
