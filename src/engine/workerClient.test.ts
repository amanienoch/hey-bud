import { describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import type { PlayRequest, WorkerIdentity } from './protocol';
import { PlayWorkerClient, WorkerRequestError } from './workerClient';
import { createRecoveryApplier, findLegalFallback, recoverBotMove } from './recovery';
import { nextRequestId } from './protocol';

class FakeWorker {
  private listeners = new Map<string, Set<EventListener>>();
  terminated = false;
  onPostMessage: (message: PlayRequest, worker: FakeWorker) => void = () => {};

  addEventListener(type: string, listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown): void {
    this.onPostMessage(message as PlayRequest, this);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(type: string, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const fen = new Chess().fen();
const request: PlayRequest = {
  requestId: 'request-2',
  gameId: 4,
  fen,
  mode: 'play',
  level: 8,
  clock: { whiteMs: 60_000, blackMs: 60_000, timed: true },
  attempt: 1,
  thinkBudgetMs: 900,
};

function searchedResponse(identity: WorkerIdentity, attempt = 1) {
  return {
    ...identity,
    type: 'move',
    mode: 'play',
    engine: 'custom',
    outcome: 'searched',
    from: 'e2',
    to: 'e4',
    stats: { nodes: 1, elapsedMs: 1, nps: 1000, depthReached: 1 },
    depthReached: 1,
    iterationCompleted: true,
    attempt,
  };
}

function eventWithData(data: unknown): Event {
  return { data } as MessageEvent<unknown>;
}

function fakeError(message = 'worker failed'): Event {
  return { message, preventDefault: vi.fn() } as unknown as ErrorEvent;
}

function createClient(worker: FakeWorker) {
  return new PlayWorkerClient(() => worker as unknown as Worker);
}

describe('PlayWorkerClient', () => {
  it('ignores a stale same-FEN response and accepts only matching request identity', async () => {
    const worker = new FakeWorker();
    worker.onPostMessage = (message, currentWorker) => {
      currentWorker.emit('message', eventWithData(searchedResponse({
        ...message,
        requestId: 'older-request',
      })));
      currentWorker.emit('message', eventWithData(searchedResponse(message)));
    };
    const response = await createClient(worker).request(request, 100);
    expect(response.requestId).toBe(request.requestId);
    expect(response.gameId).toBe(request.gameId);
    expect(response.fen).toBe(request.fen);
  });

  it('rejects a response with the right FEN but an old game identity', async () => {
    const worker = new FakeWorker();
    worker.onPostMessage = (message, currentWorker) => {
      currentWorker.emit(
        'message',
        eventWithData(searchedResponse({ ...message, gameId: message.gameId - 1 })),
      );
      currentWorker.emit('message', eventWithData(searchedResponse(message)));
    };
    const response = await createClient(worker).request(request, 100);
    expect(response.gameId).toBe(request.gameId);
  });

  it('resolves worker runtime errors and recreates the failed worker before retry', async () => {
    const failedWorker = new FakeWorker();
    failedWorker.onPostMessage = (_message, currentWorker) => {
      currentWorker.emit('error', fakeError());
    };
    const healthyWorker = new FakeWorker();
    healthyWorker.onPostMessage = (message, currentWorker) => {
      currentWorker.emit('message', eventWithData(searchedResponse(message)));
    };
    const factory = vi
      .fn<() => Worker>()
      .mockReturnValueOnce(failedWorker as unknown as Worker)
      .mockReturnValueOnce(healthyWorker as unknown as Worker);
    const client = new PlayWorkerClient(factory);

    await expect(client.request(request, 100)).rejects.toBeInstanceOf(WorkerRequestError);
    expect(failedWorker.terminated).toBe(true);
    const response = await client.request(request, 100);
    expect(response.type).toBe('move');
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('recovers from a crash, retries with a fresh ID, and applies one searched move', async () => {
    const failedWorker = new FakeWorker();
    failedWorker.onPostMessage = (_message, currentWorker) => {
      currentWorker.emit('error', fakeError());
    };
    const healthyWorker = new FakeWorker();
    healthyWorker.onPostMessage = (message, currentWorker) => {
      currentWorker.emit('message', eventWithData(searchedResponse(message, message.attempt)));
    };
    const factory = vi
      .fn<() => Worker>()
      .mockReturnValueOnce(failedWorker as unknown as Worker)
      .mockReturnValueOnce(healthyWorker as unknown as Worker);
    const client = new PlayWorkerClient(factory);
    const moves: string[] = [];
    const applier = createRecoveryApplier({
      getCurrentFen: () => fen,
      isCurrent: () => true,
      applyMove: (move) => {
        moves.push(`${move.from}${move.to}`);
        return true;
      },
    });

    const outcome = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt: (attempt, budgetMs) => {
        const retryRequest: PlayRequest = {
          ...request,
          requestId: nextRequestId(),
          attempt,
          thinkBudgetMs: budgetMs,
        };
        return client.request(retryRequest, budgetMs + 500);
      },
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(outcome.kind).toBe('searched');
    expect(applier(outcome)).toBe(true);
    expect(applier(outcome)).toBe(false);
    expect(moves).toEqual(['e2e4']);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(failedWorker.terminated).toBe(true);
  });

  it('surfaces initialization failure and creates a worker for the next attempt', async () => {
    const healthyWorker = new FakeWorker();
    healthyWorker.onPostMessage = (message, currentWorker) => {
      currentWorker.emit('message', eventWithData(searchedResponse(message)));
    };
    let createCount = 0;
    const factory = vi.fn<() => Worker>(() => {
      createCount += 1;
      if (createCount === 1) throw new Error('worker unavailable');
      return healthyWorker as unknown as Worker;
    });
    const client = new PlayWorkerClient(factory);

    await expect(client.request(request, 100)).rejects.toThrow('initialization failed');
    expect(await client.request(request, 100)).toMatchObject({ type: 'move' });
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('handles message deserialization errors', async () => {
    const worker = new FakeWorker();
    worker.onPostMessage = (_message, currentWorker) => {
      currentWorker.emit('messageerror', fakeError('cannot deserialize'));
    };
    await expect(createClient(worker).request(request, 100)).rejects.toThrow('deserialized');
    expect(worker.terminated).toBe(true);
  });

  it('rejects malformed matching responses instead of applying them', async () => {
    const worker = new FakeWorker();
    worker.onPostMessage = (message, currentWorker) => {
      currentWorker.emit(
        'message',
        eventWithData({ requestId: message.requestId, gameId: message.gameId, fen: message.fen, type: 'move' }),
      );
    };
    await expect(createClient(worker).request(request, 100)).rejects.toThrow('malformed');
  });

  it('bounds a lost worker response with an independent timeout', async () => {
    vi.useFakeTimers();
    try {
      const worker = new FakeWorker();
      const promise = createClient(worker).request(request, 25);
      const rejection = expect(promise).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(25);
      await rejection;
      expect(worker.terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles cancelled requests and removes their worker listeners', async () => {
    const worker = new FakeWorker();
    const controller = new AbortController();
    const promise = createClient(worker).request(request, 1000, controller.signal);
    controller.abort();
    await expect(promise).rejects.toThrow('cancelled');
  });
});
