import { importAppModule, TICK_SIMULATION_FOLDER } from './app-modules.mjs';
import { getTickPrices } from './bar-patterns.mjs';

const { BAR_TYPES, HEIGHT_BORDERS, PAST_BAR_COUNT } = await importAppModule(TICK_SIMULATION_FOLDER, 'bar-type.ts');

const PRICE_DEVELOPMENTS = ['price fell before', 'price went sideways before', 'price rose before'];
const POSITION_COUNT = new Set(BAR_TYPES.map((barType) => barType[0])).size;
const SIZE_COUNT = HEIGHT_BORDERS.length + 1;

const BLACK = '#16181d';
const GRAY = '#6b7078';
const LIGHT_GRAY = '#a9b0ba';
const BOX_COLOR = '#f5f6f8';
const GREEN = '#1a9c7d';
const RED = '#e0484d';
const BLUE = '#2a5bd7';

const MARGIN = 24;
const HEADER_HEIGHT = 110;
const HEADING_HEIGHT = 70;
const SKETCH_WIDTH = 44;
const SKETCH_HEIGHT = 60;
const BOX_WIDTH = 270;
const BOX_HEIGHT = 124;
const BOX_PADDING = 7;
const BOX_GAP = 8;
const ROW_HEIGHT = 164;
const SIZE_WIDTH = SKETCH_WIDTH + PRICE_DEVELOPMENTS.length * (BOX_WIDTH + BOX_GAP) + MARGIN;
const PAST_BAR_DISTANCE = 7.6;
const BAR_X = 92;
const PRICES_X = 106;
const PRICES_WIDTH = BOX_WIDTH - PRICES_X - BOX_PADDING;

export function createImage(timeframe, exampleBars) {
  const width = MARGIN + SIZE_COUNT * SIZE_WIDTH;
  const height = HEADER_HEIGHT + POSITION_COUNT * (HEADING_HEIGHT + POSITION_COUNT * ROW_HEIGHT);
  const barTypes = BAR_TYPES.map((barType) => drawBarType(barType, exampleBars[barType]));
  const content = [drawHeader(timeframe), ...barTypes].join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Segoe UI, sans-serif">${content}</svg>`;
  return { svg, width, height };
}

function drawHeader(timeframe) {
  const boxExplanation = `Every box shows up to ${PAST_BAR_COUNT} bars before (pale), the bar itself and the price inside it: the real one in gray, the ticks made from it in blue.`;
  const rowExplanation =
    'The candle in front of every row shows where its bars open and close. Every box is 1 real bar, picked at random from those that fit.';

  return [
    drawText(`The ticks for every type of bar on ${timeframe}`, MARGIN, 42, 25, BLACK),
    drawText(boxExplanation, MARGIN, 72, 14, BLACK),
    drawText(rowExplanation, MARGIN, 96, 14, BLACK),
  ].join('');
}

function drawBarType(barType, exampleBar) {
  const [openSection, closeSection, heightSection, pastPriceChangeSection] = Array.from(barType, Number);
  const sizeX = MARGIN + heightSection * SIZE_WIDTH;
  const x = sizeX + SKETCH_WIDTH + pastPriceChangeSection * (BOX_WIDTH + BOX_GAP);
  const row = openSection * POSITION_COUNT + closeSection;
  const y = HEADER_HEIGHT + (openSection + 1) * HEADING_HEIGHT + row * ROW_HEIGHT;
  const isFirstOfRow = pastPriceChangeSection === 0;
  const isBelowHeading = closeSection === 0;

  const elements = [exampleBar ? drawExampleBar(exampleBar, x, y) : drawEmptyBox(x, y)];
  if (isFirstOfRow) elements.push(drawSketch(openSection, closeSection, sizeX, y));
  if (isBelowHeading) elements.push(drawText(PRICE_DEVELOPMENTS[pastPriceChangeSection], x, y - 12, 13, GRAY));
  if (isBelowHeading && isFirstOfRow) elements.push(drawText(getSizeName(heightSection), x, y - 34, 18, BLACK));
  return elements.join('');
}

function getSizeName(heightSection) {
  if (heightSection === 0) return `Less than ${HEIGHT_BORDERS[0]} times as tall as usual`;
  if (heightSection === HEIGHT_BORDERS.length) return `More than ${HEIGHT_BORDERS.at(-1)} times as tall as usual`;
  return `${HEIGHT_BORDERS[heightSection - 1]} to ${HEIGHT_BORDERS[heightSection]} times as tall as usual`;
}

function drawSketch(openSection, closeSection, x, y) {
  const sketchY = y + (BOX_HEIGHT - SKETCH_HEIGHT) / 2;
  const getY = (share) => sketchY + (1 - share) * SKETCH_HEIGHT;
  const sketchPrices = { open: (openSection + 0.5) / POSITION_COUNT, high: 1, low: 0, close: (closeSection + 0.5) / POSITION_COUNT };
  return drawCandle(sketchPrices, x + 16, 16, 1, getY);
}

function drawExampleBar({ coin, bars, i, group }, x, y) {
  const firstIndex = Math.max(0, i - PAST_BAR_COUNT);
  const pastBars = Array.from({ length: i - firstIndex }, (_value, j) => bars.getPrices(firstIndex + j));
  const barPrices = bars.getPrices(i);
  const highestPrice = Math.max(barPrices.high, ...pastBars.map(({ high }) => high));
  const lowestPrice = Math.min(barPrices.low, ...pastBars.map(({ low }) => low));
  const pixelsPerPrice = (BOX_HEIGHT - 2 * BOX_PADDING) / (highestPrice - lowestPrice);
  const getY = (price) => y + BOX_PADDING + (highestPrice - price) * pixelsPerPrice;

  const prices = [barPrices.open, ...group.flatMap(({ livePrices }) => livePrices)];
  const pricePoints = prices.map((price, j) => [x + PRICES_X + (j / (prices.length - 1)) * PRICES_WIDTH, getY(price)]);
  const tickPoints = getTickIndices(prices, getTickPrices(bars, i, group)).map((priceIndex) => pricePoints[priceIndex]);
  const startTime = new Date(group[0].openTime).toISOString().slice(0, 16).replace('T', ' ');

  return [
    drawBox(x, y, BOX_COLOR),
    ...pastBars.map((pastBar, j) => drawCandle(pastBar, x + BOX_PADDING + 2 + j * PAST_BAR_DISTANCE, 5, 0.45, getY)),
    drawCandle(barPrices, x + BAR_X, 11, 1, getY),
    drawLine(pricePoints, LIGHT_GRAY),
    drawLine(tickPoints, BLUE),
    ...tickPoints.map(([tickX, tickY]) => drawDot(tickX, tickY)),
    drawText(`${coin} ${startTime}, ${tickPoints.length} ticks`, x, y + BOX_HEIGHT + 15, 11, GRAY),
  ].join('');
}

function getTickIndices(prices, tickPrices) {
  const indices = [0];
  for (const price of tickPrices) indices.push(prices.indexOf(price, indices.at(-1)));
  indices.push(prices.length - 1);
  return indices.filter((priceIndex, tick) => prices[priceIndex] !== prices[indices[tick - 1]]);
}

function drawEmptyBox(x, y) {
  return [
    drawBox(x, y, 'none'),
    drawText('no real bar found, the backtest', x + 46, y + 58, 12, GRAY),
    drawText('uses ticks of the next smaller size', x + 46, y + 75, 12, GRAY),
  ].join('');
}

function drawBox(x, y, color) {
  return `<rect x="${x}" y="${y}" width="${BOX_WIDTH}" height="${BOX_HEIGHT}" fill="${color}" stroke="${BOX_COLOR}"/>`;
}

function drawCandle({ open, high, low, close }, centerX, width, opacity, getY) {
  const color = close >= open ? GREEN : RED;
  const bodyTop = getY(Math.max(open, close));
  const bodyHeight = Math.max(1, getY(Math.min(open, close)) - bodyTop);
  const wick = `<line x1="${centerX}" x2="${centerX}" y1="${getY(high)}" y2="${getY(low)}" stroke="${color}"/>`;
  const body = `<rect x="${centerX - width / 2}" y="${bodyTop}" width="${width}" height="${bodyHeight}" fill="${color}"/>`;
  return `<g opacity="${opacity}">${wick}${body}</g>`;
}

function drawLine(points, color) {
  return `<polyline points="${points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" fill="none" stroke="${color}"/>`;
}

function drawDot(x, y) {
  return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.8" fill="${BLUE}"/>`;
}

function drawText(text, x, y, size, color) {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}">${text}</text>`;
}
