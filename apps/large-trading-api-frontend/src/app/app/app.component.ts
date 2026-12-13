import { Component, computed, signal } from '@angular/core';
import { Bar, findBarIndex, getBarProfit, getTickerKey } from '@shared';
import { finalize, Subscription } from 'rxjs';
import { copyChartConfig, isMultiConfig, loadChartConfig, saveChartConfig } from '../chart-config/chart-config';
import { HttpService } from '../http.service';
import { ChartConfig } from '../interfaces';
import { LoadingService } from '../loader/loading.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  standalone: false,
})
export class AppComponent {
  public readonly tickers = signal<Bar[][]>([]);
  public readonly tradingCostsChecked = signal(false);
  public readonly positionSizeChecked = signal(false);
  public readonly chartingChecked = signal(true);
  public readonly indicatorsChecked = signal(true);
  public readonly running = signal(false);
  public readonly activeConfig = signal(loadChartConfig());
  public readonly isMulti = computed(() => isMultiConfig(this.activeConfig()));
  public readonly liveRunning = computed(() => this.running() && this.activeConfig().live);

  public readonly pageSize = 50;
  public readonly currentPage = signal(0);
  public readonly totalPages = computed(() => Math.ceil(this.tickers().length / this.pageSize));

  public readonly pagedTickers = computed(() => {
    const start = this.currentPage() * this.pageSize;
    return this.tickers().slice(start, start + this.pageSize);
  });

  protected readonly getTickerKey = getTickerKey;
  private liveSubscription: Subscription;
  private readonly newestSignalTimes = new WeakMap<Bar[], number>();

  constructor(
    public loadingService: LoadingService,
    private httpService: HttpService,
  ) {}

  public prevPage(): void {
    this.currentPage.update((page) => Math.max(0, page - 1));
  }

  public nextPage(): void {
    this.currentPage.update((page) => Math.min(this.totalPages() - 1, page + 1));
  }

  public run(config: ChartConfig): void {
    if (this.running()) return;

    const activeConfig = copyChartConfig(config);
    this.running.set(true);
    this.tickers.set([]);
    this.currentPage.set(0);
    this.activeConfig.set(activeConfig);

    if (activeConfig.live) {
      this.runLive(activeConfig);
    } else {
      this.runBacktest(activeConfig);
    }
  }

  public stopLive(): void {
    this.liveSubscription.unsubscribe();
    this.loadingService.setLoadingText();
  }

  private runBacktest(config: ChartConfig): void {
    this.httpService
      .getBacktestBars(config)
      .pipe(finalize(() => this.running.set(false)))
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
          if (isMultiConfig(config)) {
            this.tickers.update((tickers) =>
              [...tickers].sort((a: Bar[], b: Bar[]) => {
                return getBarProfit(a.at(-1)!, false) - getBarProfit(b.at(-1)!, false);
              }),
            );
          }

          saveChartConfig(config);
          this.loadingService.setLoadingText();
        },
      });
  }

  private runLive(config: ChartConfig): void {
    this.liveSubscription = this.httpService
      .getLiveBars(config)
      .pipe(finalize(() => this.running.set(false)))
      .subscribe({
        next: (changedBars: Bar[]) => {
          if (!this.tickers().length) {
            saveChartConfig(config);
            this.loadingService.setLoadingText();
          }

          this.tickers.update((tickers) => this.getSortedByNewestSignal(this.getMergedTickers(tickers, changedBars)));
        },
        error: (err) => {
          this.loadingService.setErrorText(err);
        },
        complete: () => {
          if (!this.tickers().length) this.loadingService.setErrorText('No data received');
        },
      });
  }

  private getMergedTickers(tickers: Bar[][], changedBars: Bar[]): Bar[][] {
    const tickerIndex: number = tickers.findIndex((bars: Bar[]) => getTickerKey(bars[0]) === getTickerKey(changedBars[0]));
    if (tickerIndex === -1) return [...tickers, changedBars];
    return tickers.map((bars: Bar[], index: number) => (index === tickerIndex ? this.getMergedBars(bars, changedBars) : bars));
  }

  private getMergedBars(bars: Bar[], changedBars: Bar[]): Bar[] {
    const mergedBars: Bar[] = [...bars];

    changedBars.forEach((changedBar: Bar) => {
      const index: number = findBarIndex(mergedBars, changedBar.times.open);

      if (index === -1) {
        mergedBars.push(changedBar);
      } else {
        mergedBars[index] = changedBar;
      }
    });

    return mergedBars;
  }

  private getSortedByNewestSignal(tickers: Bar[][]): Bar[][] {
    return [...tickers].sort((a: Bar[], b: Bar[]) => this.getNewestSignalTime(b) - this.getNewestSignalTime(a));
  }

  private getNewestSignalTime(bars: Bar[]): number {
    if (!this.newestSignalTimes.has(bars)) this.newestSignalTimes.set(bars, this.findNewestSignalTime(bars));
    return this.newestSignalTimes.get(bars)!;
  }

  private findNewestSignalTime(bars: Bar[]): number {
    for (let index = bars.length - 1; index >= 0; index--) {
      if (bars[index].backtest.signals.length) return bars[index].times.open;
    }

    return 0;
  }
}
