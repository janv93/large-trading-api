import { Bars } from '@shared';
import { FundingPayment } from './funding.interfaces';
import { TimeRange } from './time-range.interfaces';

export enum ArchivePeriod {
  Month = 'monthly',
  Day = 'daily',
}

export interface ArchivedBarDay extends TimeRange {
  bars: Bars;
}

export interface ArchivedFundingMonth extends TimeRange {
  fundingPayments: FundingPayment[];
}
