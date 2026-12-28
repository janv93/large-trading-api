window.screenshotPage = { runBacktest, setDisplayOptions, getTrendLineHoverPoint, getTradeHoverPoint, waitForFrames };

async function runBacktest(chartConfig, timeoutMs) {
  const chartConfigComponent = getComponent('chart-config');
  const appComponent = getComponent('app-root');
  chartConfigComponent.config = { ...chartConfigComponent.config, ...chartConfig };
  ng.applyChanges(chartConfigComponent);
  const runButton = document.querySelector('.run-button');
  if (runButton.disabled) throw new Error('The Run button is disabled, so the chart config of the screenshot is invalid');
  runButton.click();
  await waitUntil(() => appComponent.runStatus() === appComponent.RUN_STATUS.Idle, timeoutMs, 'The backtest did not finish');
  const loadingStatus = appComponent.loadingService.status();
  if (loadingStatus?.isError) throw new Error(`The backtest failed: ${loadingStatus.info}`);
  await waitForFrames(3);
}

async function setDisplayOptions(displayOptions) {
  const labels = [...document.querySelectorAll('.status-bar label')];

  Object.entries(displayOptions).forEach(([optionName, isChecked]) => {
    const label = labels.find((optionLabel) => optionLabel.textContent.trim() === optionName);
    if (!label) throw new Error(`The display option "${optionName}" does not exist`);
    const checkbox = label.querySelector('input');
    if (checkbox.checked !== isChecked) checkbox.click();
  });

  await waitForFrames(3);
}

function getTrendLineHoverPoint() {
  const chartComponent = getComponent('mixed-chart');
  const markersCharting = chartComponent.markersCharting;
  const trendLines = markersCharting.trendLinesPrimitive.paneView.paneRenderer.lines;
  const longestTrendLinesFirst = [...trendLines].sort((a, b) => getLineLength(b) - getLineLength(a));

  const hoverPoint = longestTrendLinesFirst
    .flatMap((trendLine) => [0.5, 0.4, 0.6, 0.3, 0.7].map((lineFraction) => getPointOnLine(trendLine, lineFraction)))
    .find((point) => {
      const nearbyTrendLineCount = trendLines.filter((trendLine) => getPointToLineDistance(point, trendLine) <= 15).length;
      return nearbyTrendLineCount === 1 && !markersCharting.isOnSignalMarker(point);
    });

  if (!hoverPoint) throw new Error('No trend line can be hovered without other trend lines or signals nearby');
  return getPagePoint(chartComponent, hoverPoint.x, hoverPoint.y);
}

function getLineLength(line) {
  return Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
}

function getPointOnLine(line, lineFraction) {
  return { x: line.x1 + (line.x2 - line.x1) * lineFraction, y: line.y1 + (line.y2 - line.y1) * lineFraction };
}

function getPointToLineDistance(point, line) {
  const deltaX = line.x2 - line.x1;
  const deltaY = line.y2 - line.y1;
  const squaredLength = deltaX * deltaX + deltaY * deltaY;
  const projection = squaredLength
    ? Math.max(0, Math.min(1, ((point.x - line.x1) * deltaX + (point.y - line.y1) * deltaY) / squaredLength))
    : 0;
  return Math.hypot(point.x - (line.x1 + projection * deltaX), point.y - (line.y1 + projection * deltaY));
}

async function getTradeHoverPoint(chartIndex, visibleBarCount) {
  const chartComponent = ng.getComponent(document.querySelectorAll('mixed-chart')[chartIndex]);
  const trades = getFittingTrades(chartComponent, visibleBarCount);
  if (!trades.length) throw new Error('The chart has no trade with an exit that fits the zoomed range');
  const trade = getUncrowdedBiggestMoveTrade(trades);
  chartComponent.viewport.setVisibleBarRange(trade.visibleRange);
  await waitForFrames(3);
  const entryMarkerBox = chartComponent.markersCharting.signalMarkersPrimitive.paneView.drawnMarkerBoxes.find(
    (markerBox) => markerBox.marker.id === trade.entryMarker.id,
  );
  if (!entryMarkerBox)
    throw new Error(`The entry signal at bar ${trade.entryBarIndex} of chart ${chartIndex} is not drawn, so it cannot be hovered`);
  return getPagePoint(chartComponent, entryMarkerBox.left + entryMarkerBox.width / 2, entryMarkerBox.top + entryMarkerBox.height / 2);
}

function getFittingTrades(chartComponent, visibleBarCount) {
  const bars = chartComponent.bars();
  if (!chartComponent.markersCharting.signalMarkers) chartComponent.markersCharting.createSignalDrawings();
  const signalMarkers = chartComponent.markersCharting.signalMarkers;
  const markerBarIndices = signalMarkers.map((m) => getMarkerBarIndex(m.id));

  return signalMarkers
    .filter((m) => m.exitSignalMarkerIds.length)
    .map((entryMarker) => getTrade(entryMarker, bars, visibleBarCount, markerBarIndices))
    .filter((trade) => trade.exitBarIndex - trade.entryBarIndex >= visibleBarCount * 0.15)
    .filter((trade) => trade.exitBarIndex - trade.entryBarIndex <= visibleBarCount * 0.6)
    .filter((trade) => trade.visibleRange.from > 0 && trade.visibleRange.to < bars.index);
}

function getUncrowdedBiggestMoveTrade(trades) {
  const fewestVisibleMarkerCount = Math.min(...trades.map((trade) => trade.visibleMarkerCount));
  const maxVisibleMarkerCount = Math.max(fewestVisibleMarkerCount, 6);

  return trades.reduce((biggestTrade, trade) => {
    if (trade.visibleMarkerCount > maxVisibleMarkerCount) return biggestTrade;
    return !biggestTrade || trade.priceMove > biggestTrade.priceMove ? trade : biggestTrade;
  }, undefined);
}

function getTrade(entryMarker, bars, visibleBarCount, markerBarIndices) {
  const entryBarIndex = getMarkerBarIndex(entryMarker.id);
  const exitBarIndex = Math.max(...entryMarker.exitSignalMarkerIds.map(getMarkerBarIndex));
  const centerBarIndex = (entryBarIndex + exitBarIndex) / 2;
  const visibleRange = { from: centerBarIndex - visibleBarCount / 2, to: centerBarIndex + visibleBarCount / 2 };
  const visibleMarkerCount = markerBarIndices.filter((barIndex) => barIndex >= visibleRange.from && barIndex <= visibleRange.to).length;
  const entryPrice = bars.closePrices.at(entryBarIndex);
  const priceMove = Math.abs(bars.closePrices.at(exitBarIndex) - entryPrice) / entryPrice;
  return { entryMarker, entryBarIndex, exitBarIndex, visibleRange, visibleMarkerCount, priceMove };
}

function getMarkerBarIndex(markerId) {
  return Number(markerId.split('-')[0]);
}

function getPagePoint(chartComponent, paneX, paneY) {
  const containerRect = chartComponent.container().nativeElement.getBoundingClientRect();
  return { x: containerRect.left + chartComponent.chart.priceScale('left').width() + paneX, y: containerRect.top + paneY };
}

function getComponent(selector) {
  return ng.getComponent(document.querySelector(selector));
}

async function waitUntil(isDone, timeoutMs, timeoutMessage) {
  const deadline = Date.now() + timeoutMs;

  while (!isDone()) {
    if (Date.now() > deadline) throw new Error(timeoutMessage);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function waitForFrames(frameCount) {
  for (let i = 0; i < frameCount; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
}
