import { Bars, NumberColumn } from './bars';
import { BarsHeader } from './interfaces';

const HEADER_LENGTH_BYTES = Uint32Array.BYTES_PER_ELEMENT;

export function encodeBars(bars: Bars): Uint8Array {
  const columns: NumberColumn[] = bars.numberColumns.filter((column) => !column.isEmpty);

  const header: BarsHeader = {
    exchange: bars.exchange,
    symbol: bars.symbol,
    feed: bars.feed,
    timeframe: bars.timeframe,
    count: bars.count,
    numberColumns: columns.map(({ name, period }) => ({ name, period })),
    objectColumnEntries: bars.objectColumns.map((column) => column.getEntries()),
  };

  const headerBytes: Uint8Array = new TextEncoder().encode(JSON.stringify(header));
  const valuesStart: number = HEADER_LENGTH_BYTES + headerBytes.length;
  const values = new Float64Array(columns.length * bars.count);
  columns.forEach((column, i) => values.set(column.getValues(), i * bars.count));
  const bytes = new Uint8Array(valuesStart + values.byteLength);
  new DataView(bytes.buffer).setUint32(0, headerBytes.length);
  bytes.set(headerBytes, HEADER_LENGTH_BYTES);
  bytes.set(new Uint8Array(values.buffer), valuesStart);
  return bytes;
}

export function decodeBars(bytes: Uint8Array): Bars {
  const headerLength: number = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  const valuesStart: number = HEADER_LENGTH_BYTES + headerLength;
  const header: BarsHeader = JSON.parse(new TextDecoder().decode(bytes.subarray(HEADER_LENGTH_BYTES, valuesStart)));
  const copiedValueBytes = new Uint8Array(bytes.subarray(valuesStart));
  const values = new Float64Array(copiedValueBytes.buffer);
  const bars = new Bars(header, header.timeframe, header.count);

  header.numberColumns.forEach(({ name, period }, i) => {
    bars.getNumberColumn(name, period).setValues(values.subarray(i * header.count, (i + 1) * header.count));
  });

  header.objectColumnEntries.forEach((entries, i) => {
    entries.forEach(([barIndex, object]) => bars.objectColumns[i].set(barIndex, object));
  });

  return bars;
}
