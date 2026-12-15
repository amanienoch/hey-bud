import type { ClockSnapshot, PositionInput } from '../game/core';
import type { PositionStats, ScoredMove } from './search';
import { THINK_BUDGET_MS } from './config';
import type { EngineId } from './types';

export type WorkerIdentity = {
  requestId: string;
  gameId: number;
  fen: string;
};

export type PlayRequest = WorkerIdentity & {
  mode: 'play';
  level: number;
  history?: PositionInput;
  clock: ClockSnapshot;
  attempt: number;
  thinkBudgetMs: number;
};

export type AnalyzeRequest = WorkerIdentity & {
  mode: 'analyze';
  maxTimeMs?: number;
  history?: PositionInput;
};

export type RequestMessage = PlayRequest | AnalyzeRequest;

export type SearchedMoveResponse = WorkerIdentity & {
  type: 'move';
  mode: 'play';
  engine: EngineId;
  outcome: 'searched';
  from: string;
  to: string;
  promotion?: string;
  stats: PositionStats;
  depthReached: number;
  iterationCompleted: true;
  attempt: number;
};

export type FallbackMoveResponse = WorkerIdentity & {
  type: 'move';
  mode: 'play';
  engine: EngineId;
  outcome: 'fallback';
  from: string;
  to: string;
  promotion?: string;
  stats: PositionStats;
  depthReached: 0;
  iterationCompleted: false;
  attempt: number;
};

export type BotResponse = SearchedMoveResponse | FallbackMoveResponse;

export type TerminalResponse = WorkerIdentity & {
  type: 'terminal';
  mode: 'play';
  engine: EngineId;
  reason: 'no-legal-moves';
  attempt: number;
};

export type EngineErrorReason =
  | 'invalid-request'
  | 'invalid-position'
  | 'invalid-history'
  | 'history-mismatch'
  | 'search-failed';

export type PlayErrorResponse = WorkerIdentity & {
  type: 'error';
  mode: 'play';
  engine: EngineId;
  reason: EngineErrorReason;
  message: string;
  recoverable: boolean;
  attempt: number;
};

export type AnalyzeResponse = WorkerIdentity & {
  type: 'analysis';
  mode: 'analyze';
  engine: EngineId;
  best: { from: string; to: string } | null;
  moves: ScoredMove[];
  stats: PositionStats;
};

export type AnalyzeErrorResponse = WorkerIdentity & {
  type: 'error';
  mode: 'analyze';
  engine: EngineId;
  reason: EngineErrorReason;
  message: string;
  recoverable: boolean;
};

export type WorkerResponse =
  | BotResponse
  | TerminalResponse
  | PlayErrorResponse
  | AnalyzeResponse
  | AnalyzeErrorResponse;

let requestSequence = 0;

export function nextRequestId(): string {
  requestSequence += 1;
  return `hey-bud-${requestSequence}`;
}

export function isWorkerIdentity(value: unknown): value is WorkerIdentity {
  if (!value || typeof value !== 'object') return false;
  const identity = value as Partial<WorkerIdentity>;
  return (
    typeof identity.requestId === 'string' &&
    identity.requestId.length > 0 &&
    Number.isSafeInteger(identity.gameId) &&
    (identity.gameId ?? -1) >= 0 &&
    typeof identity.fen === 'string'
  );
}

function isMoveCoordinates(value: unknown): value is { from: string; to: string; promotion?: string } {
  if (!value || typeof value !== 'object') return false;
  const move = value as { from?: unknown; to?: unknown; promotion?: unknown };
  return (
    typeof move.from === 'string' &&
    /^[a-h][1-8]$/.test(move.from) &&
    typeof move.to === 'string' &&
    /^[a-h][1-8]$/.test(move.to) &&
    (move.promotion === undefined ||
      (typeof move.promotion === 'string' && /^[qrbn]$/.test(move.promotion)))
  );
}

function isPositionStats(value: unknown): value is PositionStats {
  if (!value || typeof value !== 'object') return false;
  const stats = value as Partial<PositionStats>;
  return (
    typeof stats.nodes === 'number' &&
    Number.isFinite(stats.nodes) &&
    stats.nodes >= 0 &&
    typeof stats.elapsedMs === 'number' &&
    Number.isFinite(stats.elapsedMs) &&
    stats.elapsedMs >= 0 &&
    typeof stats.nps === 'number' &&
    Number.isFinite(stats.nps) &&
    stats.nps >= 0 &&
    typeof stats.depthReached === 'number' &&
    Number.isSafeInteger(stats.depthReached) &&
    stats.depthReached >= 0
  );
}

function hasExpectedIdentity(value: unknown, request: WorkerIdentity): boolean {
  return (
    isWorkerIdentity(value) &&
    value.requestId === request.requestId &&
    value.gameId === request.gameId &&
    value.fen === request.fen
  );
}

function isEngineErrorReason(value: unknown): value is EngineErrorReason {
  return (
    value === 'invalid-request' ||
    value === 'invalid-position' ||
    value === 'invalid-history' ||
    value === 'history-mismatch' ||
    value === 'search-failed'
  );
}

export function isPlayWorkerResponse(
  value: unknown,
  request: PlayRequest,
): value is BotResponse | TerminalResponse | PlayErrorResponse {
  if (!hasExpectedIdentity(value, request) || !value || typeof value !== 'object') return false;
  const response = value as Partial<WorkerResponse>;
  if (response.mode !== 'play') return false;
  if ('attempt' in response && response.attempt !== request.attempt) return false;

  if (response.type === 'move') {
    const move = response as Partial<BotResponse>;
    if (
      move.engine !== 'custom' ||
      !isMoveCoordinates(value) ||
      !isPositionStats(move.stats) ||
      typeof move.attempt !== 'number'
    ) {
      return false;
    }
    if (move.outcome === 'searched') {
      return (
        move.iterationCompleted === true &&
        Number.isSafeInteger(move.depthReached) &&
        (move.depthReached ?? 0) > 0 &&
        move.stats.depthReached === move.depthReached
      );
    }
    return (
      move.outcome === 'fallback' &&
      move.iterationCompleted === false &&
      move.depthReached === 0 &&
      move.stats.depthReached === 0
    );
  }

  if (response.type === 'terminal') {
    return (
      response.engine === 'custom' &&
      response.reason === 'no-legal-moves' &&
      response.attempt === request.attempt
    );
  }

  if (response.type === 'error') {
    return (
      response.engine === 'custom' &&
      isEngineErrorReason(response.reason) &&
      typeof response.message === 'string' &&
      typeof response.recoverable === 'boolean' &&
      response.attempt === request.attempt
    );
  }
  return false;
}

export function isAnalyzeWorkerResponse(
  value: unknown,
  request: AnalyzeRequest,
): value is AnalyzeResponse | AnalyzeErrorResponse {
  if (!hasExpectedIdentity(value, request) || !value || typeof value !== 'object') return false;
  const response = value as Partial<WorkerResponse>;
  if (response.mode !== 'analyze') return false;
  if (response.type === 'error') {
    return (
      response.engine === 'custom' &&
      isEngineErrorReason(response.reason) &&
      typeof response.message === 'string' &&
      typeof response.recoverable === 'boolean'
    );
  }
  if (response.type !== 'analysis' || response.engine !== 'custom' || !isPositionStats(response.stats)) {
    return false;
  }
  const analysis = response as Partial<AnalyzeResponse>;
  return (
    (analysis.best === null || isMoveCoordinates(analysis.best)) &&
    Array.isArray(analysis.moves) &&
    analysis.moves.every(
      (move) =>
        isMoveCoordinates(move) &&
        typeof move.san === 'string' &&
        typeof move.score === 'number' &&
        Number.isFinite(move.score),
    )
  );
}

export function isRequestMessage(value: unknown): value is RequestMessage {
  if (!isWorkerIdentity(value) || !value || typeof value !== 'object') return false;
  const request = value as Partial<RequestMessage>;
  if (request.mode === 'analyze') {
    return request.maxTimeMs === undefined ||
      (typeof request.maxTimeMs === 'number' &&
        Number.isFinite(request.maxTimeMs) &&
        request.maxTimeMs > 0);
  }
  if (
    request.mode !== 'play' ||
    !Number.isSafeInteger(request.level) ||
    (request.level ?? 0) < 1 ||
    (request.level ?? 0) > 8 ||
    !Number.isSafeInteger(request.attempt) ||
    (request.attempt ?? -1) < 0 ||
    typeof request.thinkBudgetMs !== 'number' ||
    !Number.isFinite(request.thinkBudgetMs) ||
    request.thinkBudgetMs <= 0 ||
    request.thinkBudgetMs > THINK_BUDGET_MS
  ) {
    return false;
  }

  const clock = request.clock;
  return (
    !!clock &&
    typeof clock.timed === 'boolean' &&
    (clock.whiteMs === null ||
      (typeof clock.whiteMs === 'number' && Number.isFinite(clock.whiteMs) && clock.whiteMs >= 0)) &&
    (clock.blackMs === null ||
      (typeof clock.blackMs === 'number' && Number.isFinite(clock.blackMs) && clock.blackMs >= 0)) &&
    (clock.timed
      ? clock.whiteMs !== null && clock.blackMs !== null
      : clock.whiteMs === null && clock.blackMs === null)
  );
}
