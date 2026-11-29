import { Component, computed, signal } from '@angular/core';
import { Bar, ChartConfig, getBarProfit } from '@shared';
import { finalize } from 'rxjs';
import {
  copyChartConfig,
  isMultiConfig,
  loadChartConfig,
  saveChartConfig,
} from '../chart-config/chart-config';
import { HttpService } from '../http.service';
import { LoadingService } from '../loader/loading.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  standalone: false,
})
export class AppComponent {
  public readonly tickers = signal<Bar[][]>([]);
  public readonly commissionChecked = signal(false);
  public readonly positionSizeChecked = signal(false);
  public readonly chartingChecked = signal(true);
  public readonly indicatorsChecked = signal(true);
  public readonly backtestRunning = signal(false);
  public readonly activeConfig = signal(loadChartConfig());
  public readonly isMulti = computed(() => isMultiConfig(this.activeConfig()));

  public readonly pageSize = 50;
  public readonly currentPage = signal(0);
  public readonly totalPages = computed(() =>
    Math.ceil(this.tickers().length / this.pageSize),
  );

  public readonly pagedTickers = computed(() => {
    const start = this.currentPage() * this.pageSize;
    return this.tickers().slice(start, start + this.pageSize);
  });

  constructor(
    public loadingService: LoadingService,
    private httpService: HttpService,
  ) {
    this.runBacktest(this.activeConfig());
  }

  public prevPage(): void {
    this.currentPage.update((page) => Math.max(0, page - 1));
  }

  public nextPage(): void {
    this.currentPage.update((page) =>
      Math.min(this.totalPages() - 1, page + 1),
    );
  }

  public runBacktest(config: ChartConfig): void {
    if (this.backtestRunning()) return;

    const activeConfig = copyChartConfig(config);
    this.backtestRunning.set(true);
    this.tickers.set([]);
    this.currentPage.set(0);
    this.activeConfig.set(activeConfig);

    this.httpService
      .backtest(activeConfig)
      .pipe(finalize(() => this.backtestRunning.set(false)))
      .subscribe({
        next: (bars: Bar[]) => {
          this.tickers.update((tickers) => [...tickers, bars]);
        },
        error: (err) => {
          this.loadingService.setErrorText(err);
        },
        complete: () => {
          if (!this.tickers().length) {
            this.loadingService.setErrorText('No data received');
            return;
          }
          if (isMultiConfig(activeConfig)) {
            this.tickers.update((tickers) =>
              [...tickers].sort((a: Bar[], b: Bar[]) => {
                return (
                  getBarProfit(a.at(-1)!, false) -
                  getBarProfit(b.at(-1)!, false)
                );
              }),
            );
          }

          saveChartConfig(activeConfig);
          this.loadingService.setLoadingText();
        },
      });
  }
}
