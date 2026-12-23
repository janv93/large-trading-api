import { Injectable, signal } from '@angular/core';
import { Bar, Exchange, StrategyDefinition } from '@shared';
import { ChartConfig } from '@interfaces';

@Injectable({
  providedIn: 'root',
})
export class HttpService {
  public readonly isBackendConnected = signal(false);
  private readonly BASE_URL = 'http://127.0.0.1:3000';

  private runResponse?: Promise<Response>;

  constructor() {
    const connection = new EventSource(`${this.BASE_URL}/connection`);
    connection.onopen = () => this.isBackendConnected.set(true);
    connection.onerror = () => this.isBackendConnected.set(false);
  }

  public async *fetchBars(config: ChartConfig): AsyncGenerator<Bar[]> {
    const path: string = config.live ? '/live' : '/backtest';

    this.runResponse = fetch(this.BASE_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(this.createRequestBody(config)),
    });

    try {
      const response: Response = await this.runResponse;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const decoder = new TextDecoder();
      let buffer = '';

      for await (const chunk of response.body as any) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines: string[] = buffer.split('\n');
        buffer = lines.pop()!;

        for (const line of lines) {
          if (line.trim()) yield this.parseBars(line);
        }
      }

      if (buffer.trim()) yield this.parseBars(buffer);
    } finally {
      this.runResponse = undefined;
    }
  }

  public async sendStop(): Promise<void> {
    const response: Response | undefined = await this.runResponse;
    const runId: string | null | undefined = response?.headers.get('X-Run-Id');
    if (!runId) throw new Error('The backend did not provide a run ID.');
    const stopResponse: Response = await fetch(`${this.BASE_URL}/stop/${runId}`, { method: 'POST' });
    if (!stopResponse.ok) throw new Error(`Could not stop the run (HTTP ${stopResponse.status}).`);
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

  private createRequestBody(config: ChartConfig): object {
    const { autoSymbols, rank, timeframe, times, commission, strategy, strategySettings, autoParams, symbols } = config;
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

  private parseBars(line: string): Bar[] {
    const parsedLine = JSON.parse(line);
    if (!Array.isArray(parsedLine)) throw new Error(parsedLine.error);
    return parsedLine;
  }
}
