import { Injectable } from '@angular/core';
import { AlpacaFeed, Bar, Exchange, ExchangeSymbol } from '@shared';
import { Observable } from 'rxjs';
import { ChartConfig } from '@interfaces';
import { LoadingService } from './loader/loading.service';
import { StrategyConfigs } from './strategy-configs';

@Injectable({
  providedIn: 'root',
})
export class HttpService {
  private baseUrl = 'http://127.0.0.1:3000';

  constructor(private loadingService: LoadingService) {}

  public getBacktestBars(config: ChartConfig): Observable<Bar[]> {
    this.loadingService.setLoadingText('Fetching backtest', '/backtest');
    return this.fetchBars('/backtest', this.createRequestBody(config, config.symbols));
  }

  public getLiveBars(config: ChartConfig): Observable<Bar[]> {
    const symbols: ExchangeSymbol[] = config.symbols.map((symbol) =>
      symbol.exchange === Exchange.Alpaca ? { ...symbol, feed: AlpacaFeed.Iex } : symbol,
    );

    this.loadingService.setLoadingText('Fetching live', '/live');
    return this.fetchBars('/live', this.createRequestBody(config, symbols));
  }

  public async fetchSymbols(exchange: Exchange): Promise<string[]> {
    const response = await fetch(`${this.baseUrl}/symbols?exchange=${exchange}`);
    const symbols = await response.json();
    if (!Array.isArray(symbols)) throw new Error(symbols.error);
    return symbols;
  }

  private createRequestBody(config: ChartConfig, symbols: ExchangeSymbol[]): object {
    const { autoSymbols, rank, timeframe, times, commission } = config;

    return {
      timeframe,
      times,
      commission,
      autoSymbols,
      ...(autoSymbols ? { rank } : { symbols }),
      strategy: (() => {
        const strategyConfig = StrategyConfigs[config.strategy];

        return {
          strategy: config.strategy,
          autoParams: config.autoParams,
          config: config.autoParams ? strategyConfig?.autoParams : strategyConfig?.default,
        };
      })(),
    };
  }

  private fetchBars(path: string, body: object): Observable<Bar[]> {
    const url = this.baseUrl + path;

    return new Observable<Bar[]>((observer) => {
      const controller = new AbortController();

      (async () => {
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (!response.ok) throw new Error(`HTTP ${response.status}`);

          const decoder = new TextDecoder();
          let buffer = '';

          for await (const chunk of response.body as any) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop()!;

            for (const line of lines) {
              if (line.trim()) observer.next(this.parseBars(line));
            }
          }

          if (buffer.trim()) observer.next(this.parseBars(buffer));
          observer.complete();
        } catch (err: any) {
          if (err?.name !== 'AbortError') observer.error(err);
        }
      })();

      return () => controller.abort();
    });
  }

  private parseBars(line: string): Bar[] {
    const parsed = JSON.parse(line);
    if (!Array.isArray(parsed)) throw new Error(parsed.error);
    return parsed;
  }
}
