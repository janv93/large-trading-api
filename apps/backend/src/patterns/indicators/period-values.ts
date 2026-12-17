import { PeriodValue } from '@shared';

export function getUpdatedPeriodValues(periodValues: PeriodValue[] | undefined, period: number, value: number): PeriodValue[] {
  const otherPeriodValues: PeriodValue[] = (periodValues ?? []).filter((periodValue: PeriodValue) => periodValue.period !== period);
  return [...otherPeriodValues, { period, value }];
}
