import { Component, ElementRef, input, OnChanges, OnInit, output, SimpleChanges, ViewChild } from '@angular/core';
import { AlpacaFeed, Exchange, ExchangeSymbol, getExchangeTimeframes, Strategy, Timeframe } from '@shared';
import { ChartConfig } from '../interfaces';
import { copyChartConfig, normalizeChartConfig } from './chart-config';

@Component({
  selector: 'chart-config',
  templateUrl: './chart-config.component.html',
  styleUrls: ['./chart-config.component.scss'],
  standalone: false,
})
export class ChartConfigComponent implements OnChanges, OnInit {
  public readonly initialConfig = input.required<ChartConfig>();
  public readonly disabled = input(false);
  public readonly liveRunning = input(false);
  public readonly runRequested = output<ChartConfig>();
  public readonly stopRequested = output<void>();
  public config: ChartConfig;

  public readonly strategies = Object.values(Strategy).sort((a, b) => a.localeCompare(b));
  public readonly exchanges = Object.values(Exchange).sort((a, b) => a.localeCompare(b));

  @ViewChild('symbolsPopover') private symbolsPopover?: ElementRef<HTMLElement>;
  @ViewChild('runButton') private runButton?: ElementRef<HTMLButtonElement>;
  private runOriginControl?: HTMLInputElement | HTMLSelectElement;

  public ngOnInit(): void {
    this.config = copyChartConfig(this.initialConfig());
  }

  public ngOnChanges(changes: SimpleChanges): void {
    if (changes['disabled']?.previousValue !== true || changes['disabled'].currentValue !== false || !this.runOriginControl) return;

    const control = this.runOriginControl;
    this.runOriginControl = undefined;

    setTimeout(() => {
      control.classList.remove('run-origin');
      control.focus();
    });
  }

  public get timeframes(): Timeframe[] {
    const exchanges: Exchange[] = this.config.autoSymbols
      ? [Exchange.Alpaca, Exchange.Binance]
      : this.config.symbols.map((item: ExchangeSymbol) => item.exchange);

    return Object.values(Timeframe).filter((timeframe: Timeframe) =>
      exchanges.every((exchange: Exchange) => getExchangeTimeframes(exchange).includes(timeframe)),
    );
  }

  public get canRun(): boolean {
    const hasSymbols: boolean =
      this.config.autoSymbols || (this.config.symbols.length > 0 && this.config.symbols.every((item) => item.symbol.trim().length > 0));

    return hasSymbols && this.timeframes.includes(this.config.timeframe);
  }

  public addSymbol(): void {
    this.config.symbols.push({ exchange: Exchange.Binance, symbol: '' });
  }

  public setExchange(item: ExchangeSymbol, exchange: Exchange): void {
    item.exchange = exchange;
    if (exchange !== Exchange.Alpaca) delete item.feed;
  }

  public setIexFeed(item: ExchangeSymbol, enabled: boolean): void {
    if (enabled) {
      item.feed = AlpacaFeed.Iex;
    } else {
      delete item.feed;
    }
  }

  public deleteSymbol(index: number): void {
    if (this.config.symbols.length === 1) return;
    this.config.symbols.splice(index, 1);
  }

  public deleteSymbolOnClick(index: number): void {
    this.deleteSymbol(index);
    setTimeout(() => this.symbolsPopover?.nativeElement.focus());
  }

  public normalizeSymbol(symbol: ExchangeSymbol): void {
    symbol.symbol = symbol.symbol.trim().toUpperCase();
  }

  public setTimes(value: number): void {
    this.config.times = Math.max(1, Math.trunc(Number(value) || 1));
  }

  public runOnEnter(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;

    event.preventDefault();
    this.runOriginControl = target;
    target.classList.add('run-origin');
    this.run();
  }

  public closeSymbolsOnEnter(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.closeSymbols();
  }

  public deleteSymbolOnEnter(index: number, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.deleteSymbol(index);
    this.closeSymbols();
  }

  public run(): void {
    if (!this.canRun) return;
    const config = normalizeChartConfig(this.config);
    this.config = copyChartConfig(config);
    this.runRequested.emit(config);
  }

  private closeSymbols(): void {
    this.config.symbols.forEach((symbol) => {
      symbol.symbol = symbol.symbol.trim().toUpperCase();
    });

    this.symbolsPopover?.nativeElement.hidePopover();
    setTimeout(() => this.runButton?.nativeElement.focus());
  }
}
