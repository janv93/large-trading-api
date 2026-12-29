import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RateLimitBudgetReport } from '@interfaces';
import { clock } from '@utils';
import { AxiosResponse } from 'axios';
import executionContext from '../../src/execution-context';
import RateLimiter from '../../src/exchanges/rate-limiter';

function createRandom(seed: number): () => number {
  let state: number = seed;

  return (): number => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function getBudgetReport(response: AxiosResponse): RateLimitBudgetReport {
  return { remainingWeight: Number(response.headers.remaining), resetTime: Date.now() + Number(response.headers.resetIn) };
}

function createResponse(status: number, headers: unknown): AxiosResponse {
  return { status, headers } as AxiosResponse;
}

function createManualExchange() {
  const responders: ((headers: unknown) => void)[] = [];

  return {
    send: (): Promise<AxiosResponse> =>
      new Promise((resolve) => responders.push((headers: unknown) => resolve({ headers } as AxiosResponse))),
    respond: (index: number, headers: unknown): void => responders[index](headers),
    getSentCount: (): number => responders.length,
  };
}

function createExchange(processRequest: (weight: number) => { isAccepted: boolean; headers: unknown }, random: () => number) {
  let refusalCount = 0;

  const send = (weight: number): Promise<AxiosResponse> =>
    new Promise((resolve, reject) => {
      setTimeout(() => {
        const { isAccepted, headers } = processRequest(weight);
        if (!isAccepted) refusalCount++;
        const response = { status: isAccepted ? 200 : 429, headers } as AxiosResponse;
        setTimeout(() => (isAccepted ? resolve(response) : reject({ response })), random() * 300);
      }, random() * 300);
    });

  return { send, getRefusalCount: (): number => refusalCount };
}

function createFixedWindowExchange(limit: number, windowMs: number, random: () => number) {
  let windowEnd = 0;
  let usedWeight = 0;

  return createExchange((weight: number) => {
    if (Date.now() >= windowEnd) {
      windowEnd = (Math.floor(Date.now() / windowMs) + 1) * windowMs;
      usedWeight = 0;
    }

    const isAccepted: boolean = usedWeight + weight <= limit;
    if (isAccepted) usedWeight += weight;
    return { isAccepted, headers: { remaining: limit - usedWeight, resetIn: windowEnd - Date.now() } };
  }, random);
}

function createRefillingExchange(limit: number, windowMs: number, random: () => number) {
  let tokens: number = limit;
  let lastRefillTime = 0;

  return createExchange((weight: number) => {
    tokens = Math.min(limit, tokens + ((Date.now() - lastRefillTime) * limit) / windowMs);
    lastRefillTime = Date.now();
    const isAccepted: boolean = tokens >= weight;
    if (isAccepted) tokens -= weight;
    return { isAccepted, headers: { remaining: Math.floor(tokens), resetIn: Math.ceil(((limit - tokens) * windowMs) / limit) } };
  }, random);
}

describe('rate limiter', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([
    ['a fixed window', createFixedWindowExchange],
    ['a refilling budget', createRefillingExchange],
  ])('never exceeds %s while many requests run in parallel and respond out of order', async (_, createSimulatedExchange) => {
    const random: () => number = createRandom(42);
    const exchange = createSimulatedExchange(100, 10_000, random);
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
    const weights: number[] = Array.from({ length: 300 }, () => 1 + Math.floor(random() * 5));
    const responses: Promise<AxiosResponse>[] = [];

    for (const weight of weights) {
      responses.push(rateLimiter.send(weight, () => exchange.send(weight)));
      await jest.advanceTimersByTimeAsync(random() * 200);
    }

    const totalWeight: number = weights.reduce((sum: number, weight: number) => sum + weight, 0);
    const shortestDurationMs: number = ((totalWeight - 100) / 100) * 10_000;
    await jest.advanceTimersByTimeAsync(shortestDurationMs * 1.25);
    const results = await Promise.allSettled(responses);

    expect(exchange.getRefusalCount()).toBe(0);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
  });

  it('sends one request while the budget is unknown and the rest once its response reports the budget', async () => {
    const exchange = createManualExchange();
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
    for (let i = 0; i < 5; i++) rateLimiter.send(2, exchange.send);
    await jest.advanceTimersByTimeAsync(0);

    expect(exchange.getSentCount()).toBe(1);

    exchange.respond(0, { remaining: 6, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(0);

    expect(exchange.getSentCount()).toBe(4);
  });

  it('keeps the lowest remaining budget when an older response arrives late', async () => {
    const exchange = createManualExchange();
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
    for (let i = 0; i < 10; i++) rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 2, resetIn: 10_000 });
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(2, { remaining: 0, resetIn: 10_000 });
    exchange.respond(1, { remaining: 1, resetIn: 10_000 });
    await jest.advanceTimersByTimeAsync(9999);

    expect(exchange.getSentCount()).toBe(3);
  });

  it('waits only for a running request while running requests hold the rest of the budget', async () => {
    const exchange = createManualExchange();
    const onWait = jest.fn();
    const rateLimiter = new RateLimiter(getBudgetReport, onWait);
    for (let i = 0; i < 12; i++) rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 11, resetIn: 60_000 });
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(1, { remaining: 1, resetIn: 60_000 });
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    const sentCountWhileRunning: number = exchange.getSentCount();
    for (let i = 2; i < 12; i++) exchange.respond(i, { remaining: 1, resetIn: 60_000 });
    await jest.advanceTimersByTimeAsync(0);

    expect([sentCountWhileRunning, exchange.getSentCount()]).toEqual([12, 13]);
    expect(onWait).not.toHaveBeenCalled();
  });

  it('uses the budget of the next window as soon as the current window ends', async () => {
    const exchange = createManualExchange();
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
    for (let i = 0; i < 12; i++) rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 2, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(1, { remaining: 0, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(2, { remaining: 50, resetIn: 31_000 });
    await jest.advanceTimersByTimeAsync(999);

    expect(exchange.getSentCount()).toBe(3);

    await jest.advanceTimersByTimeAsync(1);

    expect(exchange.getSentCount()).toBe(12);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'sends a request when the budget resets after the time was read %i times',
    async (readCountBeforeReset) => {
      const exchange = createManualExchange();
      const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
      rateLimiter.send(1, exchange.send);
      await jest.advanceTimersByTimeAsync(0);
      exchange.respond(0, { remaining: 0, resetIn: 1000 });
      await jest.advanceTimersByTimeAsync(0);
      let readCount = 0;
      jest.spyOn(clock, 'now').mockImplementation(() => (readCount++ < readCountBeforeReset ? 999 : 1000));
      rateLimiter.send(1, exchange.send);
      await jest.advanceTimersByTimeAsync(10);

      expect(exchange.getSentCount()).toBe(2);
    },
  );

  it('runs at most 50 requests at the same time and starts a waiting one for every finished one', async () => {
    const exchange = createManualExchange();
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
    const startedRequests: number[] = [];

    for (let i = 0; i < 120; i++) {
      rateLimiter.send(1, () => {
        startedRequests.push(i);
        return exchange.send();
      });
    }

    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 1000, resetIn: 10_000 });
    await jest.advanceTimersByTimeAsync(0);

    expect(startedRequests).toHaveLength(51);

    for (let i = 1; i < 11; i++) exchange.respond(i, { remaining: 1000, resetIn: 10_000 });
    await jest.advanceTimersByTimeAsync(0);

    expect(startedRequests.sort((a, b) => a - b)).toEqual(Array.from({ length: 61 }, (_, i) => i));
  });

  it('never starts the waiting requests of a stopped run and lets later requests through', async () => {
    const exchange = createManualExchange();
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);
    const abortController = new AbortController();
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);

    const stoppedRequests: Promise<AxiosResponse>[] = executionContext.run(abortController.signal, () =>
      Array.from({ length: 200 }, () => rateLimiter.send(1, exchange.send)),
    );

    const results = Promise.allSettled(stoppedRequests);
    await jest.advanceTimersByTimeAsync(0);
    abortController.abort();

    expect((await results).every((result) => result.status === 'rejected')).toBe(true);
    expect(exchange.getSentCount()).toBe(1);

    exchange.respond(0, { remaining: 1000, resetIn: 10_000 });
    for (let i = 0; i < 50; i++) rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);

    expect(exchange.getSentCount()).toBe(51);
  });

  it('learns the budget from a refused request and sends it again after the reset', async () => {
    const onWait = jest.fn();
    const rateLimiter = new RateLimiter(getBudgetReport, onWait);
    let sentCount = 0;

    const send = (): Promise<AxiosResponse> =>
      rateLimiter.send(1, async () => {
        sentCount++;
        if (sentCount === 1) throw { response: createResponse(429, { remaining: 0, resetIn: 5000 }) };
        return createResponse(200, { remaining: 10, resetIn: 5000 });
      });

    const responses: Promise<AxiosResponse[]> = Promise.all([send(), send(), send()]);
    await jest.advanceTimersByTimeAsync(4999);

    expect(sentCount).toBe(1);
    expect(onWait).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);

    expect(sentCount).toBe(4);
    await expect(responses).resolves.toHaveLength(3);
  });

  it.each([
    ['reports no budget', {}],
    ['still reports enough budget', { remaining: 50, resetIn: 5000 }],
  ])('fails a refused request whose response %s', async (_, headers) => {
    const rateLimiter = new RateLimiter(getBudgetReport, () => undefined);

    const response: Promise<AxiosResponse> = rateLimiter.send(1, async () => {
      throw { response: createResponse(429, headers) };
    });

    await expect(response).rejects.toHaveProperty('response.status', 429);
  });

  it('notifies the wait once while one request after another waits for a reset', async () => {
    const exchange = createManualExchange();
    const onWait = jest.fn();
    const rateLimiter = new RateLimiter(getBudgetReport, onWait);
    for (let i = 0; i < 3; i++) rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 0, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(1000);
    exchange.respond(1, { remaining: 0, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(1000);

    expect(exchange.getSentCount()).toBe(3);
    expect(onWait).toHaveBeenCalledTimes(1);
  });

  it('notifies the wait once while a heavy request still waits and a lighter one fits into the budget', async () => {
    const exchange = createManualExchange();
    const onWait = jest.fn();
    const rateLimiter = new RateLimiter(getBudgetReport, onWait);
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 1, resetIn: 10_000 });
    await jest.advanceTimersByTimeAsync(0);
    rateLimiter.send(2, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(1, { remaining: 0, resetIn: 10_000 });
    await jest.advanceTimersByTimeAsync(0);
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);

    expect(exchange.getSentCount()).toBe(2);
    expect(onWait).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for the reset when the client disconnects and notifies the next wait again', async () => {
    const exchange = createManualExchange();
    const onWait = jest.fn();
    const rateLimiter = new RateLimiter(getBudgetReport, onWait);
    const abortController = new AbortController();
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(0, { remaining: 0, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(0);
    const stoppedRequest: Promise<AxiosResponse> = executionContext.run(abortController.signal, () => rateLimiter.send(1, exchange.send));
    await jest.advanceTimersByTimeAsync(0);
    abortController.abort();

    await expect(stoppedRequest).rejects.toMatchObject({ name: 'AbortError' });
    expect(exchange.getSentCount()).toBe(1);

    await jest.advanceTimersByTimeAsync(1000);
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);
    exchange.respond(1, { remaining: 0, resetIn: 1000 });
    await jest.advanceTimersByTimeAsync(0);
    rateLimiter.send(1, exchange.send);
    await jest.advanceTimersByTimeAsync(0);

    expect(onWait).toHaveBeenCalledTimes(2);
  });
});
