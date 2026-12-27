import { SignalReference, TrailingStopLoss } from '@shared';

export interface BacktesterState {
  positions?: BacktesterPosition[];
  profitWithCosts?: number;
  profitWithoutCosts?: number;
  barIndex?: number;
}

export interface BacktesterPosition {
  exited: boolean;
  entrySize: number; // size at entry, does not change - positive means long, negative short
  price: number;
  entryPrice: number;
  highestPrice: number; // starts at 0 because we can't evaluate intra bar if the high was reached after the entryPrice
  lowestPrice: number; // starts at Infinity for the same reason
  liquidationPrice: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  trailingStopLoss?: TrailingStopLoss;
  entrySignalReference: SignalReference;
  exitSignalReference?: SignalReference;
}
