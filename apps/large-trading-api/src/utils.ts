import { BacktestSignal } from '@shared';

export function createSignal(signal: Omit<BacktestSignal, 'uniqueIdentifier'> & { uniqueIdentifier: unknown }): BacktestSignal {
  return { ...signal, uniqueIdentifier: JSON.stringify(signal.uniqueIdentifier) };
}
