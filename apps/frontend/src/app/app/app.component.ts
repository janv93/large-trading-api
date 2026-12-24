import { Component, computed, linkedSignal, signal } from '@angular/core';
import { Bars } from '@shared';
import { ChartConfig, RunStatus } from '@interfaces';
import { getBarProfit } from '@utils';
import { isMultiConfig, loadChartConfig, saveChartConfig } from '../chart-config/chart-config';
import { HttpService } from '../http.service';
import { LoadingService } from '../loader/loading.service';
import { getTickerKey } from './tickers';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  standalone: false,
})
export class AppComponent {
  public readonly PAGE_SIZE = 50;
  public readonly tickers = signal<Bars[]>([]);
  public readonly tradingCostsChecked = signal(false);
  public readonly positionSizeChecked = signal(false);
  public readonly chartingChecked = signal(true);
  public readonly indicatorsChecked = linkedSignal(() => !this.isMulti());
  public readonly runStatus = signal(RunStatus.Idle);
  public readonly activeConfig = signal(loadChartConfig());
  public readonly isMulti = computed(() => isMultiConfig(this.activeConfig()));
  public readonly currentPage = signal(0);
  public readonly totalPages = computed(() => Math.ceil(this.tickers().length / this.PAGE_SIZE));

  public readonly pagedTickers = computed(() => {
    const startIndex: number = this.currentPage() * this.PAGE_SIZE;
    return this.tickers().slice(startIndex, startIndex + this.PAGE_SIZE);
  });

  protected readonly getTickerKey = getTickerKey;
  protected readonly RUN_STATUS = RunStatus;
  private readonly newestSignalTimes = new WeakMap<Bars, number>();

  constructor(
    public loadingService: LoadingService,
    private httpService: HttpService,
  ) {}

  public prevPage(): void {
    this.currentPage.update((page: number) => Math.max(0, page - 1));
  }

  public nextPage(): void {
    this.currentPage.update((page: number) => Math.min(this.totalPages() - 1, page + 1));
  }

  public async run(config: ChartConfig): Promise<void> {
    if (this.runStatus() !== RunStatus.Idle) return;
    this.runStatus.set(RunStatus.Running);
    this.tickers.set([]);
    this.currentPage.set(0);
    this.activeConfig.set(config);
    this.loadingService.showLoading(config.live ? 'Fetching live' : 'Fetching backtest', config.live ? '/live' : '/backtest');

    try {
      for await (const bars of this.httpService.fetchBars(config)) {
        if (this.runStatus() === RunStatus.Stopping) continue;

        if (config.live) {
          this.addLiveBars(config, bars);
        } else {
          this.tickers.update((tickers: Bars[]) => [...tickers, bars]);
        }
      }

      if (this.runStatus() === RunStatus.Stopping) {
        this.loadingService.hide();
      } else if (!this.tickers().length) {
        this.loadingService.showError('No data received');
      } else if (!config.live) {
        this.completeBacktest(config);
      }
    } catch (err) {
      this.loadingService.showError(err instanceof Error ? err : String(err));
    } finally {
      this.runStatus.set(RunStatus.Idle);
    }
  }

  public async stop(): Promise<void> {
    if (this.runStatus() !== RunStatus.Running) return;
    this.runStatus.set(RunStatus.Stopping);

    try {
      await this.httpService.sendStop();
    } catch (err) {
      if (this.runStatus() !== RunStatus.Stopping) return;
      this.runStatus.set(RunStatus.Running);
      this.loadingService.showError(err instanceof Error ? err : String(err));
    }
  }

  private completeBacktest(config: ChartConfig): void {
    if (isMultiConfig(config)) this.tickers.update((tickers: Bars[]) => this.getSortedByProfit(tickers));
    saveChartConfig(config);
    this.loadingService.hide();
  }

  private addLiveBars(config: ChartConfig, changedBars: Bars): void {
    if (!this.tickers().length) {
      saveChartConfig(config);
      this.loadingService.hide();
    }

    this.tickers.update((tickers: Bars[]) => this.getSortedByNewestSignal(this.getMergedTickers(tickers, changedBars)));
  }

  private getMergedTickers(tickers: Bars[], changedBars: Bars): Bars[] {
    const tickerIndex: number = tickers.findIndex((bars: Bars) => getTickerKey(bars) === getTickerKey(changedBars));
    if (tickerIndex === -1) return [...tickers, changedBars];
    return tickers.map((bars: Bars, i: number) => (i === tickerIndex ? bars.merge(changedBars) : bars));
  }

  private getSortedByProfit(tickers: Bars[]): Bars[] {
    return [...tickers].sort((a: Bars, b: Bars) => getBarProfit(a, a.count - 1, false) - getBarProfit(b, b.count - 1, false));
  }

  private getSortedByNewestSignal(tickers: Bars[]): Bars[] {
    return [...tickers].sort((a: Bars, b: Bars) => this.getNewestSignalTime(b) - this.getNewestSignalTime(a));
  }

  private getNewestSignalTime(bars: Bars): number {
    if (!this.newestSignalTimes.has(bars)) this.newestSignalTimes.set(bars, this.findNewestSignalTime(bars));
    return this.newestSignalTimes.get(bars)!;
  }

  private findNewestSignalTime(bars: Bars): number {
    for (let i = bars.count - 1; i >= 0; i--) {
      if (bars.getSignals(i).length) return bars.openTimes.at(i);
    }

    return 0;
  }
}
