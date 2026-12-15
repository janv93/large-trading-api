import { Injectable, signal } from '@angular/core';
import { LoadingStatus } from '@interfaces';

@Injectable({
  providedIn: 'root',
})
export class LoadingService {
  public readonly status = signal<LoadingStatus | undefined>(undefined);

  public showLoading(text: string, info: string): void {
    this.status.set({ text, info, isError: false });
  }

  public showError(error: Error | string): void {
    const info: string = typeof error === 'string' ? error : error.message || String(error);
    this.status.set({ text: 'Received error', info, isError: true });
  }

  public hide(): void {
    this.status.set(undefined);
  }
}
