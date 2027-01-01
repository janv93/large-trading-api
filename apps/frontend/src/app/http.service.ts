import { Injectable, signal } from '@angular/core';
import {
  Bars,
  Exchange,
  FRAME_HEADER_BYTES,
  FrameType,
  StrategyDefinition,
  decodeBars,
  getFrameContentLength,
  getFrameType,
} from '@shared';
import { ChartConfig } from '@interfaces';
import { ByteReader } from './byte-reader';

@Injectable({
  providedIn: 'root',
})
export class HttpService {
  public readonly isBackendConnected = signal<boolean | undefined>(undefined);
  private readonly BASE_URL = 'http://127.0.0.1:3000';

  private runResponse?: Promise<Response>;

  constructor() {
    const connection = new EventSource(`${this.BASE_URL}/connection`);
    connection.onopen = () => this.isBackendConnected.set(true);
    connection.onerror = () => this.isBackendConnected.set(false);
  }

  public async *fetchBars(config: ChartConfig): AsyncGenerator<Bars> {
    const path: string = config.live ? '/live' : '/backtest';

    this.runResponse = fetch(this.BASE_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(this.createRequestBody(config)),
    });

    try {
      const response: Response = await this.runResponse;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      yield* this.readBars(new ByteReader(response.body!.getReader()));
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
    const { autoSymbols, rank, timeframe, barCountInThousands, commission, strategy, strategySettings, autoParams, symbols } = config;
    const { params, autoParamsRanges } = strategySettings[strategy];

    return {
      timeframe,
      barCountInThousands,
      commission,
      autoSymbols,
      ...(autoSymbols ? { rank } : { symbols }),
      strategy,
      ...(autoParams ? { autoParamsRanges } : { params }),
      autoParamsIncludeTradingCosts: config.autoParamsIncludeTradingCosts,
      simulateTicks: config.simulateTicks,
    };
  }

  private async *readBars(byteReader: ByteReader): AsyncGenerator<Bars> {
    try {
      while (await byteReader.hasMoreBytes()) {
        const frameHeader: Uint8Array = await byteReader.readBytes(FRAME_HEADER_BYTES);
        const content: Uint8Array = await byteReader.readBytes(getFrameContentLength(frameHeader));

        switch (getFrameType(frameHeader)) {
          case FrameType.Bars:
            yield decodeBars(content);
            break;
          case FrameType.Error:
            throw new Error(new TextDecoder().decode(content));
        }
      }
    } finally {
      await byteReader.cancel();
    }
  }
}
