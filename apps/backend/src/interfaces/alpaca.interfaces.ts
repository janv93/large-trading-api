import { Bars } from '@shared';

export interface AlpacaBarPage {
  nextPageToken: string;
  bars: Bars;
}

export interface AlpacaStockSplit {
  id: string;
  symbol: string;
}

export interface AlpacaSession {
  open: number;
  close: number;
}
