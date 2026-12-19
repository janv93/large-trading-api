import { Injectable } from '@angular/core';
import { AlpacaFeed, Bar, Exchange, ExchangeSymbol, StrategyDefinition } from '@shared';
import { Observable } from 'rxjs';
import { ChartConfig } from '@interfaces';

@Injectable({
  providedIn: 'root',
})
export class HttpService {
  private readonly BASE_URL = 'http://127.0.0.1:3000';

  public fetchBacktestBars(config: ChartConfig): Observable<Bar[]> {
    return this.fetchBars('/backtest', this.createRequestBody(config, config.symbols));
  }

  public fetchLiveBars(config: ChartConfig): Observable<Bar[]> {
    const symbols: ExchangeSymbol[] = config.symbols.map((symbol: ExchangeSymbol) =>
      symbol.exchange === Exchange.Alpaca ? { ...symbol, feed: AlpacaFeed.Iex } : symbol,
    );

    return this.fetchBars('/live', this.createRequestBody(config, symbols));
  }

  public async fetchStrategies(): Promise<StrategyDefinition[]> {
    const response: Response = await fetch(`${this.BASE_URL}/strategies`);
    return response.json();
  }

  public async fetchSymbols(exchange: Exchange): Promise<string[]> {
    const response: Response = await fetch(`${this.BASE_URL}/symbols?exchange=${exchange}`);
    const symbols = await response.json();
    if (!Array.isArray(symbols)) throw new Error(symbols.error);
    return symbols;
  }

  private createRequestBody(config: ChartConfig, symbols: ExchangeSymbol[]): object {
    const { autoSymbols, rank, timeframe, times, commission, strategy, strategySettings, autoParams } = config;
    const { params, autoParamsRanges } = strategySettings[strategy];

    return {
      timeframe,
      times,
      commission,
      autoSymbols,
      ...(autoSymbols ? { rank } : { symbols }),
      strategy,
      ...(autoParams ? { autoParamsRanges } : { params }),
    };
  }

  private fetchBars(path: string, body: object): Observable<Bar[]> {
    return new Observable<Bar[]>((observer) => {
      const abortController = new AbortController();

      (async () => {
        try {
          const response: Response = await fetch(this.BASE_URL + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: abortController.signal,
          });

          if (!response.ok) throw new Error(`HTTP ${response.status}`);

          const decoder = new TextDecoder();
          let buffer = '';

          for await (const chunk of response.body as any) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines: string[] = buffer.split('\n');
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

      return () => abortController.abort();
    });
  }

  private parseBars(line: string): Bar[] {
    const parsedLine = JSON.parse(line);
    if (!Array.isArray(parsedLine)) throw new Error(parsedLine.error);
    return parsedLine;
  }
}
