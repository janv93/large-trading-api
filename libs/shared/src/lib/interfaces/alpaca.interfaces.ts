import { Bar } from './shared.interfaces';

export interface AlpacaResponse {
  nextPageToken: string;
  bars: Bar[];
}

export interface AlpacaSession {
  open: number;
  close: number;
}
