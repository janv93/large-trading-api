import { Bar } from '@shared';

export interface AlpacaBarPage {
  nextPageToken: string;
  bars: Bar[];
}

export interface AlpacaStockSplit {
  id: string;
  symbol: string;
}

export interface AlpacaSession {
  open: number;
  close: number;
}
