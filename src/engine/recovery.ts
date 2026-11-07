import { Chess } from 'chess.js';
import { THINK_BUDGET_MS } from './config';
import type {
  BotResponse,
  FallbackMoveResponse,
  PlayErrorResponse,
  PlayRequest,
  SearchedMoveResponse,
  TerminalResponse,
} from './protocol';
import { WorkerRequestError } from './workerClient';
import type { ClockSnapshot, UciMove } from '../game/core';

export type RecoveryPolicy = {
  maxRetries: number;
  retryBudgetMs: number;
};

export const INITIAL_SEARCH_BUDGET_MS = THINK_BUDGET_MS;
export const WORKER_TIMEOUT_GRACE_MS = 500;
export const SAFE_CLOCK_RESERVE_MS = 1000;

export const RECOVERY_POLICIES: Readonly<Record<number, RecoveryPolicy>> = {
  1: { maxRetries: 0, retryBudgetMs: 0 },
  2: { maxRetries: 0, retryBudgetMs: 0 },
  3: { maxRetries: 0, retryBudgetMs: 0 },
  4: { maxRetries: 0, retryBudgetMs: 0 },
  5: { maxRetries: 0, retryBudgetMs: 0 },
  6: { maxRetries: 0, retryBudgetMs: 0 },
  7: { maxRetries: 0, retryBudgetMs: 0 },
  8: { maxRetries: 1, retryBudgetMs: 900 },
};

export function getRecoveryPolicy(level: number): RecoveryPolicy {
  return RECOVERY_POLICIES[level] ?? { maxRetries: 0, retryBudgetMs: 0 };
}

export function retryBudgetFromClock(
  configuredBudgetMs: number,
  clock: ClockSnapshot,
  sideToMove: 'w' | 'b',
): number | null {
  if (configuredBudgetMs <= 0) return null;
  if (!clock.timed) return configuredBudgetMs;
  const remainingMs = sideToMove === 'w' ? clock.whiteMs : clock.blackMs;
  if (remainingMs === null) return null;
  const availableMs = remainingMs - SAFE_CLOCK_RESERVE_MS - WORKER_TIMEOUT_GRACE_MS;
  if (availableMs <= 0) return null;
  return Math.floor(Math.min(configuredBudgetMs, availableMs));
}

export function findLegalFallback(fen: string): UciMove | null {
  const game = new Chess(fen);
  const move = game.moves({ verbose: true })[0];
  if (!move) return null;
  return {
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {}),
  };
}

export function isLegalResponseMove(fen: string, response: BotResponse): boolean {
  const game = new Chess(fen);
  return game.moves({ verbose: true }).some(
    (move) =>
      move.from === response.from &&
      move.to === response.to &&
      (move.promotion ?? undefined) === (response.promotion ?? undefined),
  );
}

export type RecoveryOutcome =
  | { kind: 'searched'; response: SearchedMoveResponse }
  | {
      kind: 'fallback';
      source: 'worker';
      response: FallbackMoveResponse;
      move: UciMove;
      attempt: number;
      fallbackAfter: 'first-attempt' | 'retry';
      depthReached: 0;
      iterationCompleted: false;
    }
  | {
      kind: 'fallback';
      source: 'recovery';
      move: UciMove;
      attempt: number;
      fallbackAfter: 'first-attempt' | 'retry';
      depthReached: 0;
      iterationCompleted: false;
    }
  | { kind: 'terminal'; response?: TerminalResponse }
  | { kind: 'discarded' };

export function createRecoveryApplier(options: {
  getCurrentFen: () => string;
  isCurrent: () => boolean;
  applyMove: (move: UciMove) => boolean;
}): (outcome: RecoveryOutcome) => boolean {
  let applied = false;
  return (outcome) => {
    if (
      applied ||
      !options.isCurrent() ||
      outcome.kind === 'terminal' ||
      outcome.kind === 'discarded'
    ) {
      return false;
    }

    const fen = options.getCurrentFen();
    const candidate =
      outcome.kind === 'searched'
        ? {
            from: outcome.response.from as UciMove['from'],
            to: outcome.response.to as UciMove['to'],
            ...(outcome.response.promotion
              ? { promotion: outcome.response.promotion as UciMove['promotion'] }
              : {}),
          }
        : outcome.move;
    const game = new Chess(fen);
    const legal = game.moves({ verbose: true }).some(
      (legalMove) =>
        legalMove.from === candidate.from &&
        legalMove.to === candidate.to &&
        (legalMove.promotion ?? undefined) === (candidate.promotion ?? undefined),
    );
    if (!legal || !options.applyMove(candidate)) return false;
    applied = true;
    return true;
  };
}

export type RecoveryAttemptResponse = BotResponse | TerminalResponse | PlayErrorResponse;

export async function recoverBotMove(options: {
  level: number;
  isCurrent: () => boolean;
  getRetryBudgetMs: (configuredBudgetMs: number) => number | null;
  runAttempt: (attempt: number, budgetMs: number) => Promise<RecoveryAttemptResponse>;
  getLegalFallback: () => UciMove | null;
}): Promise<RecoveryOutcome> {
  const policy = getRecoveryPolicy(options.level);
  let attempt = 0;
  let budgetMs = INITIAL_SEARCH_BUDGET_MS;

  const fallbackAfter = (index: number): 'first-attempt' | 'retry' =>
    index === 0 ? 'first-attempt' : 'retry';

  const makeFallback = (index: number): RecoveryOutcome => {
    if (!options.isCurrent()) return { kind: 'discarded' };
    const move = options.getLegalFallback();
    if (!move) return { kind: 'terminal' };
    return {
      kind: 'fallback',
      source: 'recovery',
      move,
      attempt: index,
      fallbackAfter: fallbackAfter(index),
      depthReached: 0,
      iterationCompleted: false,
    };
  };

  while (true) {
    if (!options.isCurrent()) return { kind: 'discarded' };

    let response: RecoveryAttemptResponse;
    try {
      response = await options.runAttempt(attempt, budgetMs);
    } catch (error) {
      if (!options.isCurrent()) return { kind: 'discarded' };
      if (!(error instanceof WorkerRequestError) || !error.recoverable) throw error;
      if (attempt < policy.maxRetries) {
        const retryBudgetMs = options.getRetryBudgetMs(policy.retryBudgetMs);
        if (retryBudgetMs !== null && retryBudgetMs > 0 && options.isCurrent()) {
          attempt += 1;
          budgetMs = retryBudgetMs;
          continue;
        }
      }
      return makeFallback(attempt);
    }

    if (!options.isCurrent()) return { kind: 'discarded' };
    if (response.type === 'terminal') return { kind: 'terminal', response };
    if (response.type === 'move' && response.outcome === 'searched') {
      return { kind: 'searched', response };
    }

    const incompleteResponse =
      response.type === 'move' && response.outcome === 'fallback' ? response : null;
    if (response.type === 'error' && !response.recoverable) {
      return makeFallback(attempt);
    }

    if (attempt < policy.maxRetries) {
      const retryBudgetMs = options.getRetryBudgetMs(policy.retryBudgetMs);
      if (retryBudgetMs !== null && retryBudgetMs > 0 && options.isCurrent()) {
        attempt += 1;
        budgetMs = retryBudgetMs;
        continue;
      }
    }

    if (incompleteResponse) {
      return {
        kind: 'fallback',
        source: 'worker',
        response: incompleteResponse,
        move: {
          from: incompleteResponse.from as UciMove['from'],
          to: incompleteResponse.to as UciMove['to'],
          ...(incompleteResponse.promotion
            ? { promotion: incompleteResponse.promotion as UciMove['promotion'] }
            : {}),
        },
        attempt,
        fallbackAfter: fallbackAfter(attempt),
        depthReached: incompleteResponse.depthReached,
        iterationCompleted: incompleteResponse.iterationCompleted,
      };
    }

    return makeFallback(attempt);
  }
}

export function requestForAttempt(
  base: Omit<PlayRequest, 'attempt' | 'thinkBudgetMs' | 'clock'>,
  attempt: number,
  thinkBudgetMs: number,
  clock: ClockSnapshot,
): PlayRequest {
  return { ...base, attempt, thinkBudgetMs, clock };
}
