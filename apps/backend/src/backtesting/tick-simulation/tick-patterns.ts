import { Timeframe } from '@shared';
import { TickPatterns } from '@interfaces';
import { readFileSync } from 'fs';
import * as path from 'path';
import { gunzipSync } from 'zlib';

const zippedPatterns: Buffer = readFileSync(path.join(__dirname, 'tick-patterns.json.gz'));
const patternsByTimeframe: Record<string, TickPatterns> = JSON.parse(gunzipSync(zippedPatterns).toString());

export function getTickPatterns(timeframe: Timeframe): TickPatterns {
  return patternsByTimeframe[timeframe] ?? patternsByTimeframe[Timeframe._1Month];
}
