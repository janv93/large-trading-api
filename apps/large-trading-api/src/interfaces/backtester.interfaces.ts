import { SignalReference } from '@shared';

export interface BacktesterState {
  positions?: BacktesterPosition[];
  profitWithCosts?: number;
  profitWithoutCosts?: number;
  barIndex?: number;
}

export interface BacktesterPosition {
  closed: boolean;
  entrySize: number; // size at entry, does not change - positive means long, negative short
  price: number;
  entryPrice: number;
  highestPrice?: number; // optional because we can't evaluate intra bar if the high was reached after the entryPrice
  lowestPrice?: number; // as above
  liquidationPrice: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  openSignalReference: SignalReference;
  closeSignalReference?: SignalReference;
}
