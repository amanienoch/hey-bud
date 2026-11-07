import { analyzePosition, playSearch, MODIFIED_CONFIG } from './search';
import type { PlayResult } from './search';
import { Chess } from 'chess.js';
import type { PositionInput } from '../game/core';
import { replayPosition } from '../game/core';
import {
  isRequestMessage,
  type AnalyzeErrorResponse,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type PlayErrorResponse,
  type PlayRequest,
  type TerminalResponse,
  type WorkerResponse,
  type WorkerIdentity,
} from './protocol';

export type {
  AnalyzeResponse,
  BotResponse,
  EngineErrorReason,
  PlayErrorResponse as EngineErrorResponse,
  PlayRequest,
  RequestMessage,
  TerminalResponse,
  WorkerResponse,
} from './protocol';

/**
 * A play/analyze request carries unique request/game identity and the FEN
 * position identity. Play requests may also carry reconstructable history.
 *
 * History handling is STRICT:
 *  - `history` absent        -> legacy path, `new Chess(fen)` (old callers).
 *  - `history` present+valid -> replay baseFen+moves; the reconstructed FEN must
 *                              EXACTLY equal `fen`, preserving repetition.
 *  - `history` present+invalid (bad base FEN / illegal move) -> ERROR response,
 *                              never a silent FEN-only fallback.
 *  - `history` valid but reconstructs a DIFFERENT position than `fen` -> ERROR,
 *                              never a search of the wrong position.
 */
/** Result of resolving a position without falling back to an unverified FEN. */
export type ResolveResult =
  | { ok: true; game: Chess }
  | { ok: false; reason: 'invalid-history' | 'history-mismatch'; message: string };

export function resolveGame(fen: string, history?: PositionInput): ResolveResult {
  // Case 1: no history supplied -> legacy behavior, unchanged.
  if (!history) {
    return { ok: true, game: new Chess(fen) };
  }

  // Cases 2–4: history was explicitly provided and must be honored.
  const replayed = replayPosition(history);
  if (!replayed) {
    // Case 3: the supplied history is malformed (bad base FEN or illegal move).
    return {
      ok: false,
      reason: 'invalid-history',
      message: 'Could not replay the supplied position history (bad base FEN or illegal move).',
    };
  }
  if (replayed.fen() !== fen) {
    // Case 4: valid history, but it reconstructs a different position than the
    // request asked for — searching it would move on the wrong board.
    return {
      ok: false,
      reason: 'history-mismatch',
      message: `Reconstructed position does not match the requested FEN (got ${replayed.fen()}).`,
    };
  }
  // Case 2: valid, matching history — repetition + draw context preserved.
  return { ok: true, game: replayed };
}

/**
 * Message handler. `postMessage` is injectable so tests can drive the handler
 * in Node (where `self` is undefined) without a real worker.
 */
export function handleMessage(
  event: MessageEvent<unknown>,
  postMessage?: (msg: WorkerResponse) => void,
) {
  const rawRequest = event.data;
  const post = postMessage ?? ((msg: WorkerResponse) => (self as unknown as Worker).postMessage(msg));

  if (!isRequestMessage(rawRequest)) {
    const identity = rawRequest as Partial<WorkerIdentity> | null;
    if (
      identity &&
      typeof identity.requestId === 'string' &&
      Number.isSafeInteger(identity.gameId) &&
      typeof identity.fen === 'string'
    ) {
      const mode = identityMode(rawRequest);
      if (mode === 'analyze') {
        post({
          ...identity as WorkerIdentity,
          type: 'error',
          mode,
          engine: 'custom',
          reason: 'invalid-request',
          message: 'The worker request was malformed.',
          recoverable: false,
        } satisfies AnalyzeErrorResponse);
      } else {
        const request = rawRequest as Partial<PlayRequest>;
        post({
          ...identity as WorkerIdentity,
          type: 'error',
          mode: 'play',
          engine: 'custom',
          reason: 'invalid-request',
          message: 'The worker request was malformed.',
          recoverable: false,
          attempt: Number.isSafeInteger(request.attempt) ? request.attempt! : 0,
        } satisfies PlayErrorResponse);
      }
    }
    return;
  }

  try {
    if (rawRequest.mode === 'analyze') {
      handleAnalyze(rawRequest, post);
    } else {
      handlePlay(rawRequest, post);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown engine worker error.';
    if (rawRequest.mode === 'analyze') {
      post({
        ...identityOf(rawRequest),
        type: 'error',
        mode: 'analyze',
        engine: 'custom',
        reason: 'search-failed',
        message,
        recoverable: true,
      });
    } else {
      post({
        ...identityOf(rawRequest),
        type: 'error',
        mode: 'play',
        engine: 'custom',
        reason: 'search-failed',
        message,
        recoverable: true,
        attempt: rawRequest.attempt,
      });
    }
  }
}

function identityMode(value: unknown): 'play' | 'analyze' {
  return value && typeof value === 'object' && (value as { mode?: unknown }).mode === 'analyze'
    ? 'analyze'
    : 'play';
}

function identityOf(request: WorkerIdentity): WorkerIdentity {
  return { requestId: request.requestId, gameId: request.gameId, fen: request.fen };
}

function resolveForRequest(
  request: WorkerIdentity & { history?: PositionInput },
  post: (msg: WorkerResponse) => void,
): Chess | null {
  let resolved: ResolveResult;
  try {
    resolved = resolveGame(request.fen, request.history);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The requested position is invalid.';
    if ('mode' in request && request.mode === 'analyze') {
      post({
        ...identityOf(request),
        type: 'error',
        mode: 'analyze',
        engine: 'custom',
        reason: 'invalid-position',
        message,
        recoverable: false,
      });
    } else {
      const playRequest = request as PlayRequest;
      post({
        ...identityOf(request),
        type: 'error',
        mode: 'play',
        engine: 'custom',
        reason: 'invalid-position',
        message,
        recoverable: false,
        attempt: playRequest.attempt,
      });
    }
    return null;
  }
  if (!resolved.ok) {
    const reason = resolved.reason;
    const message = resolved.message;
    if ('mode' in request && request.mode === 'analyze') {
      post({
        ...identityOf(request),
        type: 'error',
        mode: 'analyze',
        engine: 'custom',
        reason,
        message,
        recoverable: false,
      });
    } else {
      const playRequest = request as PlayRequest;
      post({
        ...identityOf(request),
        type: 'error',
        mode: 'play',
        engine: 'custom',
        reason,
        message,
        recoverable: false,
        attempt: playRequest.attempt,
      });
    }
    return null;
  }
  return resolved.game;
}

function handleAnalyze(request: AnalyzeRequest, post: (msg: WorkerResponse) => void): void {
  const game = resolveForRequest(request, post);
  if (!game) return;
  const result = analyzePosition(game, request.maxTimeMs ?? 400, MODIFIED_CONFIG);
  post({
    ...identityOf(request),
    type: 'analysis',
    mode: 'analyze',
    engine: 'custom',
    best: result.best,
    moves: result.moves,
    stats: result.stats,
  } satisfies AnalyzeResponse);
}

function handlePlay(request: PlayRequest, post: (msg: WorkerResponse) => void): void {
  const game = resolveForRequest(request, post);
  if (!game) return;
  const legalMoves = game.moves({ verbose: true });
  if (legalMoves.length === 0) {
    post({
      ...identityOf(request),
      type: 'terminal',
      mode: 'play',
      engine: 'custom',
      reason: 'no-legal-moves',
      attempt: request.attempt,
    } satisfies TerminalResponse);
    return;
  }

  const now = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  const result = playSearch(game, request.level, MODIFIED_CONFIG, {
    deadlineMs: now() + request.thinkBudgetMs,
  });

  if (!result) {
    post({
      ...identityOf(request),
      type: 'terminal',
      mode: 'play',
      engine: 'custom',
      reason: 'no-legal-moves',
      attempt: request.attempt,
    } satisfies TerminalResponse);
    return;
  }

  if (result.iterationCompleted !== (result.depthReached > 0)) {
    throw new Error('Search result completion metadata is inconsistent.');
  }
  post(createBotResponse(request, result));
}

export function createBotResponse(request: PlayRequest, result: PlayResult) {
  const identity = identityOf(request);
  if (result.iterationCompleted) {
    return {
      ...identity,
      type: 'move',
      mode: 'play',
      engine: 'custom',
      outcome: 'searched',
      from: result.from,
      to: result.to,
      promotion: result.promotion,
      stats: result.stats,
      depthReached: result.depthReached,
      iterationCompleted: true,
      attempt: request.attempt,
    } as const;
  }
  return {
    ...identity,
    type: 'move',
    mode: 'play',
    engine: 'custom',
    outcome: 'fallback',
    from: result.from,
    to: result.to,
    promotion: result.promotion,
    stats: result.stats,
    depthReached: 0,
    iterationCompleted: false,
    attempt: request.attempt,
  } as const;
}

if (typeof self !== 'undefined') {
  self.onmessage = handleMessage;
}
