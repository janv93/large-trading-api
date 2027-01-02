import { Component, effect, ElementRef, input, OnChanges, OnInit, output, signal, SimpleChanges, ViewChild } from '@angular/core';
import { AlpacaFeed, Exchange, ExchangeSymbol, StrategyDefinition, StrategySettings, Timeframe } from '@shared';
import { ChartConfig, RunStatus } from '@interfaces';
import { HttpService } from '../http.service';
import {
  BAR_COUNT_IN_THOUSANDS_OPTIONS,
  copyChartConfig,
  getExchangeTimeframes,
  getKnownStrategy,
  getStrategySettings,
  isFiniteNumber,
  isPositiveInteger,
  isValidParamRange,
  MAX_RANK,
  normalizeChartConfig,
} from './chart-config';

@Component({
  selector: 'chart-config',
  templateUrl: './chart-config.component.html',
  styleUrls: ['./chart-config.component.scss'],
  standalone: false,
})
export class ChartConfigComponent implements OnChanges, OnInit {
  public readonly initialConfig = input.required<ChartConfig>();
  public readonly runStatus = input.required<RunStatus>();
  public readonly runRequested = output<ChartConfig>();
  public readonly stopRequested = output<void>();
  public readonly EXCHANGES = Object.values(Exchange).sort((a: Exchange, b: Exchange) => a.localeCompare(b));
  public readonly strategyDefinitions = signal<StrategyDefinition[]>([]);
  public config: ChartConfig;
  public suggestionsItem?: ExchangeSymbol;
  public highlightedSuggestionIndex = -1;

  protected readonly isFiniteNumber = isFiniteNumber;
  protected readonly isPositiveInteger = isPositiveInteger;
  protected readonly RUN_STATUS = RunStatus;
  protected readonly BAR_COUNT_IN_THOUSANDS_OPTIONS = BAR_COUNT_IN_THOUSANDS_OPTIONS;
  protected readonly isValidParamRange = isValidParamRange;

  @ViewChild('symbolsPopover') private symbolsPopover?: ElementRef<HTMLElement>;
  @ViewChild('runButton') private runButton?: ElementRef<HTMLButtonElement>;
  private runOriginControl?: HTMLInputElement | HTMLSelectElement;
  private symbolsByExchange = new Map<Exchange, string[]>();

  constructor(private httpService: HttpService) {
    effect(() => {
      if (this.httpService.isBackendConnected()) {
        this.loadStrategies();
        this.EXCHANGES.forEach((exchange: Exchange) => this.loadExchangeSymbols(exchange));
      }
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
    const hasSymbols: boolean = this.config.autoSymbols || (this.config.symbols.length > 0 && !this.hasInvalidSymbols);

    return (
      this.httpService.isBackendConnected() === true &&
      hasSymbols &&
      this.timeframes.includes(this.config.timeframe) &&
      isPositiveInteger(this.config.barCountInThousands) &&
      this.strategyDefinition !== undefined &&
      !this.hasInvalidParams
    );
  }

  public get barCountSliderPosition(): number {
    const { barCountInThousands } = this.config;
    const smallerOptionCount: number = BAR_COUNT_IN_THOUSANDS_OPTIONS.filter((option: number) => option < barCountInThousands).length;
    return BAR_COUNT_IN_THOUSANDS_OPTIONS.includes(barCountInThousands) ? smallerOptionCount : smallerOptionCount - 0.5;
  }

  public get strategyDefinition(): StrategyDefinition | undefined {
    return this.strategyDefinitions().find((d: StrategyDefinition) => d.name === this.config.strategy);
  }

  public get strategySettings(): StrategySettings | undefined {
    return this.strategyDefinition ? this.config.strategySettings[this.config.strategy] : undefined;
  }

  public get paramKeys(): string[] {
    return Object.keys(this.strategySettings?.params ?? {});
  }

  public get hasInvalidParams(): boolean {
    const settings: StrategySettings | undefined = this.strategySettings;
    if (!settings) return false;

    return this.config.autoParams
      ? !Object.values(settings.autoParamsRanges).every(isValidParamRange)
      : !Object.values(settings.params).every(isFiniteNumber);
  }

  public get hasInvalidSymbols(): boolean {
    return this.config.symbols.some((item: ExchangeSymbol) => !this.isValidSymbol(item));
  }

  public ngOnInit(): void {
    this.config = copyChartConfig(this.initialConfig());
  }

  public ngOnChanges(changes: SimpleChanges): void {
    const hasRunFinished: boolean = changes['runStatus']?.currentValue === RunStatus.Idle;
    if (hasRunFinished && this.runOriginControl) this.refocusRunOriginControl(this.runOriginControl);
  }

  public isValidSymbol(item: ExchangeSymbol): boolean {
    const symbol: string = item.symbol.trim();
    const exchangeSymbols: string[] | undefined = this.symbolsByExchange.get(item.exchange);
    return symbol.length > 0 && !this.isSelectedElsewhere(item, symbol) && (!exchangeSymbols || exchangeSymbols.includes(symbol));
  }

  public canChooseFeed(item: ExchangeSymbol): boolean {
    return item.exchange === Exchange.Alpaca && !this.config.live;
  }

  public hasIexFeed(item: ExchangeSymbol): boolean {
    return item.feed === AlpacaFeed.Iex;
  }

  public getSymbolSuggestions(item: ExchangeSymbol): string[] {
    const query: string = item.symbol.trim();
    if (!query) return [];
    const exchangeSymbols: string[] = this.symbolsByExchange.get(item.exchange) ?? [];
    const matchingSymbols: string[] = exchangeSymbols.filter(
      (symbol: string) => symbol.includes(query) && !this.isSelectedElsewhere(item, symbol),
    );
    const prefixSymbols: string[] = matchingSymbols.filter((symbol: string) => symbol.startsWith(query));
    const otherSymbols: string[] = matchingSymbols.filter((symbol: string) => !symbol.startsWith(query));
    return [...prefixSymbols, ...otherSymbols].slice(0, 10);
  }

  public limitRank(input: HTMLInputElement): void {
    if (this.config.rank > MAX_RANK) {
      this.config.rank = MAX_RANK;
      input.value = String(MAX_RANK);
    }
  }

  public addSymbol(): void {
    this.config.symbols.push({ exchange: Exchange.Binance, symbol: '' });
  }

  public setExchange(item: ExchangeSymbol, exchange: Exchange): void {
    item.exchange = exchange;

    if (exchange === Exchange.Alpaca) {
      item.feed = AlpacaFeed.Sip;
    } else {
      delete item.feed;
    }
  }

  public setIexFeed(item: ExchangeSymbol, enabled: boolean): void {
    item.feed = enabled ? AlpacaFeed.Iex : AlpacaFeed.Sip;
  }

  public deleteSymbolOnClick(index: number): void {
    this.config.symbols.splice(index, 1);
    setTimeout(() => this.symbolsPopover?.nativeElement.focus());
  }

  public deleteSymbolOnEnter(index: number, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.config.symbols.splice(index, 1);
    this.closeSymbols();
  }

  public setSymbol(item: ExchangeSymbol, input: HTMLInputElement): void {
    const { selectionStart, selectionEnd } = input;
    input.value = input.value.toUpperCase();
    input.setSelectionRange(selectionStart, selectionEnd);
    item.symbol = input.value;
  }

  public trimSymbol(item: ExchangeSymbol): void {
    item.symbol = item.symbol.trim();
  }

  public openSuggestions(item: ExchangeSymbol): void {
    this.suggestionsItem = item;
    this.highlightedSuggestionIndex = -1;
  }

  public closeSuggestions(): void {
    this.suggestionsItem = undefined;
  }

  public moveSuggestionHighlight(item: ExchangeSymbol, step: number, event: Event): void {
    const suggestionCount: number = this.getSymbolSuggestions(item).length;
    if (item !== this.suggestionsItem || !suggestionCount) return;
    event.preventDefault();
    this.highlightedSuggestionIndex = Math.min(Math.max(this.highlightedSuggestionIndex + step, 0), suggestionCount - 1);
  }

  public pickHighlightedSuggestion(item: ExchangeSymbol, event: Event): void {
    if (item !== this.suggestionsItem || this.highlightedSuggestionIndex < 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.pickSuggestion(item, this.getSymbolSuggestions(item)[this.highlightedSuggestionIndex]);
  }

  public pickSuggestion(item: ExchangeSymbol, symbol: string): void {
    item.symbol = symbol;
    this.closeSuggestions();
  }

  public resetParams(definition: StrategyDefinition): void {
    this.config.strategySettings[definition.name] = getStrategySettings(definition);
  }

  public setBarCountFromSlider(sliderPosition: number): void {
    this.config.barCountInThousands = BAR_COUNT_IN_THOUSANDS_OPTIONS[Math.round(sliderPosition)];
  }

  public closePopoverOnEnter(popover: HTMLElement, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.closePopover(popover);
  }

  public closeSymbolsOnEnter(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.closeSymbols();
  }

  public runOnEnter(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;

    event.preventDefault();
    if (!this.canRun) return;
    this.runOriginControl = target;
    target.classList.add('run-origin');
    this.run();
  }

  public run(): void {
    if (!this.canRun) return;
    const config: ChartConfig = normalizeChartConfig(this.config);
    this.config = copyChartConfig(config);
    this.runRequested.emit(config);
  }

  private isSelectedElsewhere(item: ExchangeSymbol, symbol: string): boolean {
    return this.config.symbols.some(
      (other: ExchangeSymbol) => other !== item && other.exchange === item.exchange && other.symbol.trim() === symbol,
    );
  }

  private async loadStrategies(): Promise<void> {
    const definitions: StrategyDefinition[] = await this.httpService.fetchStrategies();
    this.config.strategy = getKnownStrategy(this.config.strategy, definitions);

    this.config.strategySettings = Object.fromEntries(
      definitions.map((definition: StrategyDefinition) => [
        definition.name,
        getStrategySettings(definition, this.config.strategySettings[definition.name]),
      ]),
    );

    this.strategyDefinitions.set(definitions.sort((a: StrategyDefinition, b: StrategyDefinition) => a.name.localeCompare(b.name)));
  }

  private async loadExchangeSymbols(exchange: Exchange): Promise<void> {
    try {
      this.symbolsByExchange.set(exchange, await this.httpService.fetchSymbols(exchange));
    } catch (err: any) {
      console.warn(`Symbols of ${exchange} could not be loaded, so its symbols are not checked:`, err);
    }
  }

  private refocusRunOriginControl(control: HTMLInputElement | HTMLSelectElement): void {
    this.runOriginControl = undefined;

    setTimeout(() => {
      control.classList.remove('run-origin');
      control.focus();
    });
  }

  private closeSymbols(): void {
    this.config.symbols.forEach((item: ExchangeSymbol) => this.trimSymbol(item));
    this.closePopover(this.symbolsPopover?.nativeElement);
  }

  private closePopover(popover?: HTMLElement): void {
    popover?.hidePopover();
    setTimeout(() => this.runButton?.nativeElement.focus());
  }
}
