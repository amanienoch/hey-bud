import { describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import {
  getRecoveryPolicy,
  findLegalFallback,
  isLegalResponseMove,
  RECOVERY_POLICIES,
  createRecoveryApplier,
  recoverBotMove,
  retryBudgetFromClock,
  SAFE_CLOCK_RESERVE_MS,
  WORKER_TIMEOUT_GRACE_MS,
} from './recovery';
import type { FallbackMoveResponse, PlayRequest, SearchedMoveResponse } from './protocol';
import { WorkerRequestError } from './workerClient';

const fen = new Chess().fen();
const searchedMove = (attempt: number): SearchedMoveResponse => ({
  requestId: `r${attempt}`,
  gameId: 1,
  fen,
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
});
const incompleteMove = (attempt: number): FallbackMoveResponse => ({
  ...searchedMove(attempt),
  outcome: 'fallback',
  depthReached: 0,
  iterationCompleted: false,
  stats: { nodes: 1, elapsedMs: 1, nps: 1000, depthReached: 0 },
});

function request(attempt = 0): PlayRequest {
  return {
    requestId: `r${attempt}`,
    gameId: 1,
    fen,
    mode: 'play',
    level: 8,
    history: { baseFen: fen, moves: [] },
    clock: { whiteMs: 60_000, blackMs: 60_000, timed: true },
    attempt,
    thinkBudgetMs: attempt === 0 ? 1800 : 900,
  };
}

describe('central recovery policy', () => {
  it('gives levels 1–7 no retries and Maximus one retry', () => {
    for (let level = 1; level <= 7; level++) {
      expect(getRecoveryPolicy(level).maxRetries).toBe(0);
    }
    expect(RECOVERY_POLICIES[8]).toEqual({ maxRetries: 1, retryBudgetMs: 900 });
  });

  it('does not retry a completed move, regardless of its score', async () => {
    const deliberatelyWeakMove = {
      ...searchedMove(0),
      from: 'a2',
      to: 'a3',
    };
    const runAttempt = vi.fn(async () => deliberatelyWeakMove);
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(result.kind).toBe('searched');
    expect(runAttempt).toHaveBeenCalledTimes(1);
  });

  it('retries an incomplete Maximus search once and uses a completed retry', async () => {
    const runAttempt = vi
      .fn()
      .mockResolvedValueOnce(incompleteMove(0))
      .mockResolvedValueOnce(searchedMove(1));
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(runAttempt).toHaveBeenCalledTimes(2);
    expect(runAttempt.mock.calls).toEqual([[0, 1800], [1, 900]]);
    expect(result.kind).toBe('searched');
  });

  it('does not retry another incomplete result and preserves it as a fallback', async () => {
    const runAttempt = vi
      .fn()
      .mockResolvedValueOnce(incompleteMove(0))
      .mockResolvedValueOnce(incompleteMove(1));
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(runAttempt).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      kind: 'fallback',
      source: 'worker',
      attempt: 1,
      fallbackAfter: 'retry',
      depthReached: 0,
      iterationCompleted: false,
    });
  });

  it('does not retry incomplete searches for any of levels 1–7', async () => {
    for (let level = 1; level <= 7; level++) {
      const runAttempt = vi.fn(async () => incompleteMove(0));
      const result = await recoverBotMove({
        level,
        isCurrent: () => true,
        getRetryBudgetMs: () => 900,
        runAttempt,
        getLegalFallback: () => findLegalFallback(fen),
      });

      expect(runAttempt).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        kind: 'fallback',
        source: 'worker',
        attempt: 0,
        fallbackAfter: 'first-attempt',
      });
    }
  });

  it('does not retry worker failures for any of levels 1–7', async () => {
    for (let level = 1; level <= 7; level++) {
      const runAttempt = vi.fn(async () => {
        throw new WorkerRequestError('worker failed');
      });
      const result = await recoverBotMove({
        level,
        isCurrent: () => true,
        getRetryBudgetMs: () => 900,
        runAttempt,
        getLegalFallback: () => findLegalFallback(fen),
      });

      expect(runAttempt).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        kind: 'fallback',
        source: 'recovery',
        attempt: 0,
        fallbackAfter: 'first-attempt',
      });
    }
  });

  it('retries once after a recoverable worker failure', async () => {
    const runAttempt = vi
      .fn()
      .mockRejectedValueOnce(new WorkerRequestError('worker crashed'))
      .mockResolvedValueOnce(searchedMove(1));
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(runAttempt).toHaveBeenCalledTimes(2);
    expect(result.kind).toBe('searched');
  });

  it('uses a legal application fallback if the retry fails', async () => {
    const runAttempt = vi
      .fn()
      .mockRejectedValueOnce(new WorkerRequestError('first worker failed'))
      .mockRejectedValueOnce(new WorkerRequestError('retry worker failed'));
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(runAttempt).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      kind: 'fallback',
      source: 'recovery',
      attempt: 1,
      fallbackAfter: 'retry',
      depthReached: 0,
      iterationCompleted: false,
    });
    if (result.kind === 'fallback') {
      const legal = new Chess(fen).moves({ verbose: true });
      expect(legal.some((move) => move.from === result.move.from && move.to === result.move.to)).toBe(true);
    }
  });

  it('skips retry when the clock cannot preserve the safety reserve', async () => {
    const runAttempt = vi.fn(async () => incompleteMove(0));
    const clock = {
      whiteMs: SAFE_CLOCK_RESERVE_MS + WORKER_TIMEOUT_GRACE_MS,
      blackMs: 10_000,
      timed: true,
    };

    expect(retryBudgetFromClock(900, clock, 'w')).toBeNull();
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: (configured) => retryBudgetFromClock(configured, clock, 'w'),
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });
    expect(runAttempt).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ kind: 'fallback', fallbackAfter: 'first-attempt' });
  });

  it('uses the configured retry budget for untimed games', () => {
    expect(
      retryBudgetFromClock(900, { whiteMs: null, blackMs: null, timed: false }, 'w'),
    ).toBe(900);
  });

  it('does not retry or apply a stale response', async () => {
    let current = true;
    const runAttempt = vi.fn(async () => {
      current = false;
      return incompleteMove(0);
    });
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => current,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(result).toEqual({ kind: 'discarded' });
    expect(runAttempt).toHaveBeenCalledTimes(1);
  });

  it.each(['undo', 'new game'])('discards a retry completed after %s invalidation', async () => {
    let current = true;
    let resolveRetry: (response: SearchedMoveResponse) => void = () => {};
    let retryStarted: () => void = () => {};
    const retryStartedPromise = new Promise<void>((resolve) => {
      retryStarted = resolve;
    });
    const runAttempt = vi.fn((attempt: number) => {
      if (attempt === 0) return Promise.resolve(incompleteMove(0));
      return new Promise<SearchedMoveResponse>((resolve) => {
        resolveRetry = resolve;
        retryStarted();
      });
    });
    const getLegalFallback = vi.fn(() => findLegalFallback(fen));
    const pending = recoverBotMove({
      level: 8,
      isCurrent: () => current,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback,
    });

    await retryStartedPromise;
    current = false;
    resolveRetry(searchedMove(1));

    expect(await pending).toEqual({ kind: 'discarded' });
    expect(runAttempt).toHaveBeenCalledTimes(2);
    expect(getLegalFallback).not.toHaveBeenCalled();
  });

  it('does not retry terminal positions', async () => {
    const terminalFen = '7k/6Q1/5K2/8/8/8/8/8 b - - 0 1';
    const runAttempt = vi.fn(async () => ({
      requestId: 'r0',
      gameId: 1,
      fen: terminalFen,
      type: 'terminal' as const,
      mode: 'play' as const,
      engine: 'custom' as const,
      reason: 'no-legal-moves' as const,
      attempt: 0,
    }));
    const result = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt,
      getLegalFallback: () => null,
    });

    expect(result.kind).toBe('terminal');
    expect(runAttempt).toHaveBeenCalledTimes(1);
  });

  it('rejects illegal worker fallback moves', () => {
    expect(isLegalResponseMove(fen, incompleteMove(0))).toBe(true);
    expect(
      isLegalResponseMove(fen, { ...incompleteMove(0), from: 'e7', to: 'e5' }),
    ).toBe(false);
  });

  it('applies a searched retry exactly once and rejects a duplicate outcome', async () => {
    const game = new Chess(fen);
    const applyMove = vi.fn((move: { from: string; to: string; promotion?: string }) => {
      game.move(move);
      return true;
    });
    const applier = createRecoveryApplier({
      getCurrentFen: () => game.fen(),
      isCurrent: () => game.fen() === fen,
      applyMove,
    });
    const retry = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt: vi
        .fn()
        .mockResolvedValueOnce(incompleteMove(0))
        .mockResolvedValueOnce(searchedMove(1)),
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(retry.kind).toBe('searched');
    expect(applier(retry)).toBe(true);
    expect(applier(retry)).toBe(false);
    expect(applyMove).toHaveBeenCalledTimes(1);
    expect(game.history()).toEqual(['e4']);
  });

  it('applies a legal emergency fallback after both worker attempts fail', async () => {
    const game = new Chess(fen);
    const applyMove = vi.fn((move: { from: string; to: string; promotion?: string }) => {
      game.move(move);
      return true;
    });
    const applier = createRecoveryApplier({
      getCurrentFen: () => game.fen(),
      isCurrent: () => game.fen() === fen,
      applyMove,
    });
    const outcome = await recoverBotMove({
      level: 8,
      isCurrent: () => true,
      getRetryBudgetMs: () => 900,
      runAttempt: vi
        .fn()
        .mockRejectedValueOnce(new WorkerRequestError('worker crashed'))
        .mockRejectedValueOnce(new WorkerRequestError('retry crashed')),
      getLegalFallback: () => findLegalFallback(fen),
    });

    expect(outcome).toMatchObject({ kind: 'fallback', source: 'recovery', attempt: 1 });
    expect(applier(outcome)).toBe(true);
    expect(applier(outcome)).toBe(false);
    expect(applyMove).toHaveBeenCalledTimes(1);
    expect(game.history()).toHaveLength(1);
    const recorded = game.history({ verbose: true })[0];
    expect(
      new Chess(fen).moves({ verbose: true }).some(
        (move) => move.from === recorded.from && move.to === recorded.to,
      ),
    ).toBe(true);
  });
});
