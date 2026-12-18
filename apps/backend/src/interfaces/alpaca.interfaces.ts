import { Bar } from '@shared';

export interface AlpacaBarPage {
  nextPageToken: string;
  bars: Bar[];
}

export interface AlpacaSession {
  open: number;
  close: number;
}
