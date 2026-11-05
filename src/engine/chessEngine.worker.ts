import type { ScoredMove } from './search';
import { analyzePosition, playSearch, MODIFIED_CONFIG } from './search';
import { Chess } from 'chess.js';
import type { PositionInput } from '../game/core';
import { replayPosition } from '../game/core';

/**
 * A play request carries both the legacy `fen` (still used as the response
 * echo / staleness check) and the full `history` ({ baseFen, moves }). When
 * `history` is present the worker REPLAYS it onto a fresh Chess instance so
 * the search sees the real repetition history — a bare FEN cannot carry it.
 * If `history` is absent or fails to replay, the worker falls back to
 * `new Chess(fen)` so older callers keep working.
 */
export type RequestMessage =
  | { mode: 'analyze'; fen: string; maxTimeMs?: number; history?: PositionInput }
  | { mode?: undefined; fen: string; level: number; history?: PositionInput }
  | { mode: 'play'; fen: string; level: number; history?: PositionInput };

export type AnalyzeResponse = {
  fen: string;
  best: { from: string; to: string } | null;
  moves: ScoredMove[];
};

export type BotResponse = {
  fen: string;
  from: string;
  to: string;
  promotion?: string;
};

/**
 * Resolve the position to search: replay `history` when provided and valid,
 * else construct from `fen`. Returns a Chess positioned at the request.
 */
function gameFor(fen: string, history?: PositionInput): Chess {
  if (history) {
    const replayed = replayPosition(history);
    if (replayed) return replayed;
  }
  return new Chess(fen);
}

self.onmessage = (event: MessageEvent<RequestMessage>) => {
  const request = event.data;

  if (request.mode === 'analyze') {
    // Production gameplay + Coach use the Phase 1 search. Benchmarks import
    // BASELINE_CONFIG / MODIFIED_CONFIG from ./search directly.
    const game = gameFor(request.fen, request.history);
    const result = analyzePosition(game, request.maxTimeMs ?? 400, MODIFIED_CONFIG);
    (self as unknown as Worker).postMessage({
      fen: result.fen,
      best: result.best,
      moves: result.moves,
    } satisfies AnalyzeResponse);
    return;
  }

  const { fen, level } = request;
  const game = gameFor(fen, request.history);
  const result = playSearch(game, level, MODIFIED_CONFIG);
  if (!result) return;

  (self as unknown as Worker).postMessage({
    fen,
    from: result.from,
    to: result.to,
    promotion: result.promotion,
  } satisfies BotResponse);
};
