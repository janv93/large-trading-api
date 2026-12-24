import { TrendLine } from '@shared';

export enum BollingerBand {
  Lower = 'LOWER',
  Middle = 'MIDDLE',
  Upper = 'UPPER',
}

export interface RsiAverages {
  avgGain: number;
  avgLoss: number;
}

export interface DetectedRsiDivergence extends RsiDivergenceStrengths {
  originTrendLine: TrendLine;
}

export interface RsiDivergenceStrengths {
  regular?: number;
  hidden?: number;
}
