import { importAppModule, SHARED_FOLDER, TICK_SIMULATION_FOLDER } from './app-modules.mjs';

const { Bars } = await importAppModule(SHARED_FOLDER, 'index.ts');
const { calcUsualBarHeight, getBarType } = await importAppModule(TICK_SIMULATION_FOLDER, 'bar-type.ts');

const MIN_MOVE_IN_USUAL_BAR_HEIGHTS = 0.15;
const MIN_NEW_EXTREME_IN_USUAL_BAR_HEIGHTS = 0.05;

export function createBarPatterns(smallBars, timeframe, smallBarsPerBar, startDistance) {
  return createRealBars(smallBars, timeframe, smallBarsPerBar, startDistance).map(({ bars, i, group }) => {
    const { high, low } = bars.getPrices(i);
    const tickPrices = getTickPrices(bars, i, group);
    const tickPercents = tickPrices.map((price) => Math.round((100 * (price - low)) / (high - low)));
    return { timeframe, barType: getBarType(bars, i), tickPercents };
  });
}

export function createRealBars(smallBars, timeframe, smallBarsPerBar, startDistance) {
  const realBars = [];

  for (let start = 0; start < smallBarsPerBar; start += startDistance) {
    const groups = getGroups(smallBars.slice(start), smallBarsPerBar);
    const bars = createBars(groups, timeframe);

    groups.forEach((group, i) => {
      const { high, low } = bars.getPrices(i);
      if (high > low) realBars.push({ bars, i, group });
    });
  }

  return realBars;
}

function getGroups(smallBars, smallBarsPerBar) {
  const groupCount = Math.floor(smallBars.length / smallBarsPerBar);
  return Array.from({ length: groupCount }, (_value, i) => smallBars.slice(i * smallBarsPerBar, (i + 1) * smallBarsPerBar));
}

function createBars(groups, timeframe) {
  const bars = new Bars({}, timeframe);
  groups.forEach((group, i) => bars.add(i, getBarPrices(group), 0));
  return bars;
}

function getBarPrices(group) {
  const prices = [group[0].open, ...group.flatMap((smallBar) => smallBar.livePrices)];
  return { open: prices[0], high: Math.max(...prices), low: Math.min(...prices), close: prices.at(-1) };
}

export function getTickPrices(bars, i, group) {
  const barPrices = bars.getPrices(i);
  const usualBarHeight = calcUsualBarHeight(bars, i);
  const minMove = MIN_MOVE_IN_USUAL_BAR_HEIGHTS * usualBarHeight;
  const minNewExtreme = MIN_NEW_EXTREME_IN_USUAL_BAR_HEIGHTS * usualBarHeight;
  const pricesBetweenOpenAndClose = group.flatMap((smallBar) => smallBar.livePrices).slice(0, -1);
  const { open, close } = barPrices;
  const tickPrices = [open];
  let high = open;
  let low = open;

  const isHighOrLow = (price) => price === barPrices.high || price === barPrices.low;
  const isFirstTouchOfHighOrLow = (price) => isHighOrLow(price) && (price > high || price < low);

  const isNearNextHighOrLow = (price, i) => {
    const nextPrice = tickPrices[i + 1];
    return !isHighOrLow(price) && isHighOrLow(nextPrice) && Math.abs(nextPrice - price) < minNewExtreme;
  };

  for (const price of pricesBetweenOpenAndClose) {
    const isNewExtreme = price >= high + minNewExtreme || price <= low - minNewExtreme;
    const isNearLastTick = Math.abs(price - tickPrices.at(-1)) < minMove;
    const isBackAtTickBefore = price === tickPrices.at(-2);
    if (((isNearLastTick && !isNewExtreme) || isBackAtTickBefore) && !isFirstTouchOfHighOrLow(price)) continue;
    tickPrices.push(price);
    high = Math.max(high, price);
    low = Math.min(low, price);
  }

  if (isFirstTouchOfHighOrLow(close)) tickPrices.push(close);
  if (!isHighOrLow(open)) tickPrices.shift();
  return tickPrices.filter((price, i) => !isNearNextHighOrLow(price, i));
}
