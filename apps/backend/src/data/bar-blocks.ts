import { Bars, ExchangeSymbol, NumberColumn, Timeframe } from '@shared';
import { BarBlock, TimeRange } from '@interfaces';
import mongoose from 'mongoose';

const BARS_PER_BLOCK = 1000;

export function createBarBlocks(bars: Bars, timeRange: TimeRange): BarBlock[] {
  const { exchange, symbol, feed, timeframe } = bars;
  const blocks: BarBlock[] = [];
  const blockCount: number = Math.max(Math.ceil(bars.lengthAtIndex / BARS_PER_BLOCK), 1);

  for (let i = 0; i < blockCount; i++) {
    const startIndex: number = i * BARS_PER_BLOCK;
    const endIndex: number = Math.min(startIndex + BARS_PER_BLOCK, bars.lengthAtIndex);

    blocks.push({
      exchange,
      symbol,
      feed,
      timeframe,
      startTime: blocks.at(-1)?.endTime ?? timeRange.startTime,
      endTime: endIndex < bars.lengthAtIndex ? bars.openTimes.at(endIndex) : timeRange.endTime,
      barCount: endIndex - startIndex,
      lastOpenTime: endIndex > startIndex ? bars.openTimes.at(endIndex - 1) : undefined,
      openTimes: createBinary(bars.openTimes.slice(startIndex, endIndex)),
      openPrices: createBinary(bars.openPrices.slice(startIndex, endIndex)),
      highPrices: createBinary(bars.highPrices.slice(startIndex, endIndex)),
      lowPrices: createBinary(bars.lowPrices.slice(startIndex, endIndex)),
      closePrices: createBinary(bars.closePrices.slice(startIndex, endIndex)),
      volumes: createBinary(bars.volumes.slice(startIndex, endIndex)),
      tradeCounts: bars.tradeCounts.isEmpty ? undefined : createBinary(bars.tradeCounts.getValues().slice(startIndex, endIndex)),
    });
  }

  return blocks;
}

export function createBarsFromBlocks(exchangeSymbol: ExchangeSymbol, timeframe: Timeframe, blocks: BarBlock[]): Bars {
  const barCount: number = blocks.reduce((sum, block) => sum + block.barCount, 0);
  const bars = new Bars(exchangeSymbol, timeframe, barCount);
  bars.fundingRates.setValues(new Float64Array(barCount));
  let startIndex = 0;

  blocks.forEach((block) => {
    setBlockValues(bars.openTimes, block.openTimes, startIndex);
    setBlockValues(bars.openPrices, block.openPrices, startIndex);
    setBlockValues(bars.highPrices, block.highPrices, startIndex);
    setBlockValues(bars.lowPrices, block.lowPrices, startIndex);
    setBlockValues(bars.closePrices, block.closePrices, startIndex);
    setBlockValues(bars.volumes, block.volumes, startIndex);
    if (block.tradeCounts) setBlockValues(bars.tradeCounts, block.tradeCounts, startIndex);
    startIndex += block.barCount;
  });

  return bars;
}

function createBinary(values: ArrayLike<number>): mongoose.mongo.Binary {
  return new mongoose.mongo.Binary(new Uint8Array(new Float64Array(values).buffer));
}

function setBlockValues(column: NumberColumn, binary: mongoose.mongo.Binary, startIndex: number): void {
  getBinaryValues(binary).forEach((value, i) => column.set(startIndex + i, value));
}

function getBinaryValues(binary: mongoose.mongo.Binary): Float64Array {
  const alignedBytes = new Uint8Array(binary.value());
  return new Float64Array(alignedBytes.buffer);
}
