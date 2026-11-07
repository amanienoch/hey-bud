import { Chess } from 'chess.js';
import { THINK_BUDGET_MS } from './config';

export { THINK_BUDGET_MS } from './config';

/**
 * Shared chess search — single source of truth for the custom engine.
 *
 * The Web Worker (`chessEngine.worker.ts`) is a thin protocol adapter over
 * this module, and vitest imports it directly for benchmarks and tests.
 *
 * Two configurations exist so Phase 1 can be measured honestly:
 * - BASELINE (`useTT: false, ordering: 'legacy'`): the pre-Phase-1 worker
 *   algorithm. Used for reproducible benchmarks.
 * - MODIFIED (`useTT: true, ordering: 'mvv-lva'`): the Phase 1 improvement.
 *
 * Bot difficulty settings (LEVELS, budgets, noise, blunder) live here so a
 * dedicated test can guard Maximus against accidental changes.
 */

export const PIECE_VALUES: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Simplified piece-square tables, white's perspective, index 0 = a8 ... 63 = h1.
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
  5, 5, 10, 25, 25, 10, 5, 5,
  0, 0, 0, 20, 20, 0, 0, 0,
  5, -5, -10, 0, 0, -10, -5, 5,
  5, 10, 10, -20, -20, 10, 10, 5,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50,
  -40, -20, 0, 0, 0, 0, -20, -40,
  -30, 0, 10, 15, 15, 10, 0, -30,
  -30, 5, 15, 20, 20, 15, 5, -30,
  -30, 0, 15, 20, 20, 15, 0, -30,
  -30, 5, 10, 15, 15, 10, 5, -30,
  -40, -20, 0, 5, 5, 0, -20, -40,
  -50, -40, -30, -30, -30, -30, -40, -50,
];
const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 10, 10, 5, 0, -10,
  -10, 5, 5, 10, 10, 5, 5, -10,
  -10, 0, 10, 10, 10, 10, 0, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 5, 0, 0, 0, 0, 5, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];
const PST_ROOK = [
  0, 0, 0, 0, 0, 0, 0, 0,
  5, 10, 10, 10, 10, 10, 10, 5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  0, 0, 0, 5, 5, 0, 0, 0,
];
const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 5, 5, 5, 0, -10,
  -5, 0, 5, 5, 5, 5, 0, -5,
  0, 0, 5, 5, 5, 5, 0, -5,
  -10, 5, 5, 5, 5, 5, 0, -10,
  -10, 0, 5, 0, 0, 0, 0, -10,
  -20, -10, -10, -5, -5, -10, -10, -20,
];
const PST_KING_MID = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  20, 20, 0, 0, 0, 0, 20, 20,
  20, 30, 10, 0, 0, 10, 30, 20,
];
const PSTS: Record<string, number[]> = {
  p: PST_PAWN,
  n: PST_KNIGHT,
  b: PST_BISHOP,
  r: PST_ROOK,
  q: PST_QUEEN,
  k: PST_KING_MID,
};

export function evaluate(game: Chess): number {
  let score = 0;
  const board = game.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = board[r][f];
      if (!sq) continue;
      const idx = sq.color === 'w' ? r * 8 + f : (7 - r) * 8 + f;
      const value = PIECE_VALUES[sq.type] + (PSTS[sq.type][idx] ?? 0);
      score += sq.color === 'w' ? value : -value;
    }
  }
  return game.turn() === 'w' ? score : -score;
}


// Protected bot configuration — guarded by search.test.ts. Do not change the
// Maximus (level 8) entries without an explicit, separately tested decision.

/** Level: [max depth, centipawn noise, blunder chance]. Index 7 is Maximus. */
export const LEVELS: Array<[number, number, number]> = [
  [1, 180, 0.45],
  [1, 120, 0.3],
  [2, 90, 0.2],
  [2, 60, 0.1],
  [3, 35, 0.05],
  [3, 15, 0],
  [3, 5, 0],
  [3, 0, 0],
];

/** Coach analysis: depth + time budget per position. */
export const ANALYZE_MAX_DEPTH = 3;
export const ANALYZE_BUDGET_MS = 400;

/** Keep quiescence to a single capture ply so deep searches stay responsive. */
export const QUIESCENCE_DEPTH = 1;
/** Hard safety bound for capture/check-evasion extensions in quiescence. */
export const MAX_QUIESCENCE_PLY = 16;

export const MATE_SCORE = 99000;
export const MATE_THRESHOLD = 90000;
const MATE_PLY_FACTOR = 10;

/** Strip the search-ply component before caching so hits at other plies stay valid. */
export function normalizeForStore(score: number, ply: number): number {
  if (score > MATE_THRESHOLD) return score + ply * MATE_PLY_FACTOR;
  if (score < -MATE_THRESHOLD) return score - ply * MATE_PLY_FACTOR;
  return score;
}

/** Re-attach the current ply after a cache hit. */
export function denormalizeForRetrieve(stored: number, ply: number): number {
  if (stored > MATE_THRESHOLD) return stored - ply * MATE_PLY_FACTOR;
  if (stored < -MATE_THRESHOLD) return stored + ply * MATE_PLY_FACTOR;
  return stored;
}

export type OrderingMode = 'legacy' | 'mvv-lva';

export type OrderableMove = {
  from?: string;
  to?: string;
  piece?: string;
  captured?: string;
  promotion?: string;
};

/** Original ordering: captured value only (+ promotion bonus). */
export function moveOrderScoreLegacy(move: { captured?: string; promotion?: string }): number {
  let score = 0;
  if (move.captured) score += 10 * (PIECE_VALUES[move.captured] ?? 0);
  if (move.promotion) score += PIECE_VALUES[move.promotion] ?? 0;
  return score;
}

/** MVV-LVA: most valuable victim first, cheapest attacker first. Ordering only. */
export function moveOrderScoreMvvLva(move: OrderableMove): number {
  let score = 0;
  if (move.captured) {
    score += 10 * (PIECE_VALUES[move.captured] ?? 0) - (PIECE_VALUES[move.piece ?? ''] ?? 0);
  }
  if (move.promotion) score += PIECE_VALUES[move.promotion] ?? 0;
  return score;
}

const TT_MOVE_BONUS = 10_000_000;

export type HashMove = { from: string; to: string; promotion?: string } | null;

function sameMove(a: OrderableMove, b: HashMove): boolean {
  return (
    !!b && a.from === b.from && a.to === b.to && (a.promotion ?? undefined) === (b.promotion ?? undefined)
  );
}

export function orderMoves<T extends OrderableMove>(moves: T[], hashMove: HashMove, mode: OrderingMode): T[] {
  const scored =
    mode === 'mvv-lva'
      ? moves.map((m) => ({ m, s: (sameMove(m, hashMove) ? TT_MOVE_BONUS : 0) + moveOrderScoreMvvLva(m) }))
      : moves.map((m) => ({ m, s: (sameMove(m, hashMove) ? TT_MOVE_BONUS : 0) + moveOrderScoreLegacy(m) }));
  scored.sort((a, b) => b.s - a.s);
  return scored.map((e) => e.m);
}

export const TT_EXACT = 0;
export const TT_LOWER = 1;
export const TT_UPPER = 2;
export type TTFlag = typeof TT_EXACT | typeof TT_LOWER | typeof TT_UPPER;

export type TTEntry = {
  key: string;
  depth: number;
  score: number;
  flag: TTFlag;
  bestFrom: string;
  bestTo: string;
  bestPromotion?: string;
};

/**
 * Fixed-capacity transposition table keyed by full FEN and the repetition
 * counts in the move history. The history signature prevents evaluations
 * from crossing repetition-sensitive paths. Deeper entries win replacement.
 */
export class TranspositionTable {
  private map = new Map<string, TTEntry>();

  constructor(readonly maxEntries: number = 65536) {}

  static keyFor(game: Chess): string {
    const history = game.history({ verbose: true });
    const positionCounts = new Map<string, number>();
    const addPosition = (fen: string) => {
      const position = fen.split(' ').slice(0, 4).join(' ');
      positionCounts.set(position, (positionCounts.get(position) ?? 0) + 1);
    };

    if (history.length === 0) {
      addPosition(game.fen());
    } else {
      addPosition(history[0].before);
      for (const move of history) addPosition(move.after);
    }

    const repetitionContext = [...positionCounts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([position, count]) => `${position}=${count}`)
      .join(';');
    return `${game.fen()}|${repetitionContext}`;
  }

  get(key: string): TTEntry | undefined {
    return this.map.get(key);
  }

  set(entry: TTEntry): void {
    const existing = this.map.get(entry.key);
    if (existing && existing.depth > entry.depth) return;
    if (!existing && this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next();
      if (!oldest.done) this.map.delete(oldest.value);
    }
    this.map.delete(entry.key);
    this.map.set(entry.key, entry);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

export type SearchStats = { nodes: number; maxQuiescencePly?: number };

export type SearchControl = {
  /** Absolute deadline in the same time domain as `now`. */
  deadlineMs?: number;
  now?: () => number;
  shouldAbort?: () => boolean;
};

export type SearchContext = {
  tt: TranspositionTable | null;
  stats: SearchStats;
  ordering: OrderingMode;
  quiescenceDepth: number;
  control?: SearchControl;
};

export function createContext(opts?: {
  tt?: TranspositionTable | null;
  stats?: SearchStats;
  ordering?: OrderingMode;
  quiescenceDepth?: number;
  control?: SearchControl;
}): SearchContext {
  return {
    tt: opts?.tt ?? null,
    stats: opts?.stats ?? { nodes: 0 },
    ordering: opts?.ordering ?? 'legacy',
    quiescenceDepth: opts?.quiescenceDepth ?? QUIESCENCE_DEPTH,
    control: opts?.control,
  };
}

const SEARCH_ABORT = Symbol('search-abort');

function monotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function checkSearchAbort(ctx: SearchContext): void {
  const control = ctx.control;
  if (!control) return;
  if (control.shouldAbort?.()) throw SEARCH_ABORT;
  if (
    control.deadlineMs !== undefined &&
    (control.now ?? monotonicNow)() >= control.deadlineMs
  ) {
    throw SEARCH_ABORT;
  }
}

function visitNode(ctx: SearchContext, quiescencePly?: number): void {
  ctx.stats.nodes++;
  if (quiescencePly !== undefined) {
    ctx.stats.maxQuiescencePly = Math.max(ctx.stats.maxQuiescencePly ?? 0, quiescencePly);
  }
  checkSearchAbort(ctx);
}

export function findHashMove(
  moves: Array<{ from: string; to: string; promotion?: string }>,
  hash: HashMove,
): { from: string; to: string; promotion?: string } | null {
  if (!hash) return null;
  const found = moves.find(
    (m) => m.from === hash.from && m.to === hash.to && (m.promotion ?? undefined) === (hash.promotion ?? undefined),
  );
  return found ?? null;
}

export function quiesce(
  game: Chess,
  alpha: number,
  beta: number,
  qdepth: number,
  ctx: SearchContext,
  generatedMoves?: Array<{ from: string; to: string; captured?: string; promotion?: string; san?: string }>,
  ply = 0,
  qply = 0,
): number {
  visitNode(ctx, qply);
  const moves = generatedMoves ?? game.moves({ verbose: true });
  if (moves.length === 0) {
    return game.isCheck() ? -MATE_SCORE + ply * MATE_PLY_FACTOR : 0;
  }
  if (game.isDraw()) return 0;

  if (game.isCheck()) {
    if (qply >= MAX_QUIESCENCE_PLY) {
      let best = -Infinity;
      for (const move of moves) {
        checkSearchAbort(ctx);
        game.move(move as never);
        let score: number;
        try {
          ctx.stats.nodes++;
          checkSearchAbort(ctx);
          const replies = game.moves({ verbose: true });
          if (replies.length === 0) {
            score = game.isCheck() ? MATE_SCORE - (ply + 1) * MATE_PLY_FACTOR : 0;
          } else if (game.isDraw() || game.isCheck()) {
            // At the hard horizon, an unresolved check is neutral rather than
            // incorrectly treated as a stand-pat evaluation.
            score = 0;
          } else {
            score = -evaluate(game);
          }
        } finally {
          game.undo();
        }
        if (score > best) best = score;
        if (best > alpha) alpha = best;
        if (alpha >= beta) break;
      }
      return best;
    }

    let best = -Infinity;
    for (const move of moves) {
      checkSearchAbort(ctx);
      game.move(move as never);
      let score: number;
      try {
        score = -quiesce(game, -beta, -alpha, qdepth - 1, ctx, undefined, ply + 1, qply + 1);
      } finally {
        game.undo();
      }
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  const standPat = evaluate(game);
  if (qdepth <= 0 || qply >= MAX_QUIESCENCE_PLY) return standPat;
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  const captures = orderMoves(
    (moves as OrderableMove[]).filter((m) => m.captured || m.promotion),
    null,
    ctx.ordering,
  );
  for (const move of captures) {
    checkSearchAbort(ctx);
    game.move(move as never);
    let score: number;
    try {
      score = -quiesce(game, -beta, -alpha, qdepth - 1, ctx, undefined, ply + 1, qply + 1);
    } finally {
      game.undo();
    }
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

export function negamax(
  game: Chess,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  ctx: SearchContext,
): number {
  visitNode(ctx);
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) {
    return game.isCheck() ? -MATE_SCORE + ply * MATE_PLY_FACTOR : 0;
  }
  if (game.isDraw()) return 0;

  const key = ctx.tt ? TranspositionTable.keyFor(game) : null;
  let hashFrom: string | null = null;
  let hashTo: string | null = null;
  let hashPromo: string | undefined;
  if (ctx.tt && key) {
    const entry = ctx.tt.get(key);
    if (entry) {
      if (entry.depth >= depth) {
        const score = denormalizeForRetrieve(entry.score, ply);
        if (entry.flag === TT_EXACT) return score;
        if (entry.flag === TT_LOWER && score >= beta) return score;
        if (entry.flag === TT_UPPER && score <= alpha) return score;
      }
      hashFrom = entry.bestFrom;
      hashTo = entry.bestTo;
      hashPromo = entry.bestPromotion;
    }
  }
  if (depth === 0) {
    return quiesce(game, alpha, beta, ctx.quiescenceDepth, ctx, moves);
  }
  const ordered = orderMoves(
    moves,
    hashFrom && hashTo ? { from: hashFrom, to: hashTo, promotion: hashPromo } : null,
    ctx.ordering,
  );
  const originalAlpha = alpha;
  let best = -Infinity;
  let bestMove = ordered[0];
  for (const move of ordered) {
    checkSearchAbort(ctx);
    game.move(move);
    let score: number;
    try {
      score = -negamax(game, depth - 1, -beta, -alpha, ply + 1, ctx);
    } finally {
      game.undo();
    }
    if (score > best) {
      best = score;
      bestMove = move;
    }
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  if (ctx.tt && key && Number.isFinite(best)) {
    const flag: TTFlag = best <= originalAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
    ctx.tt.set({
      key,
      depth,
      score: normalizeForStore(best, ply),
      flag,
      bestFrom: bestMove.from,
      bestTo: bestMove.to,
      bestPromotion: bestMove.promotion,
    });
  }
  return best;
}

export type ScoredMove = { from: string; to: string; san: string; promotion?: string; score: number };

export type SearchConfig = { useTT: boolean; ordering: OrderingMode };

/** Legacy baseline mode in this module: no cache, legacy capture ordering. */
export const BASELINE_CONFIG: SearchConfig = { useTT: false, ordering: 'legacy' };
/** Phase 1 behavior: transposition table + MVV-LVA ordering. */
export const MODIFIED_CONFIG: SearchConfig = { useTT: true, ordering: 'mvv-lva' };

export type PositionStats = { nodes: number; elapsedMs: number; nps: number; depthReached: number };

function finalizeStats(
  stats: SearchStats,
  startedAt: number,
  depthReached: number,
  now: () => number = monotonicNow,
): PositionStats {
  const elapsedMs = Math.max(0, Math.round(now() - startedAt));
  return {
    nodes: stats.nodes,
    elapsedMs,
    nps: elapsedMs > 0 ? Math.round((stats.nodes / elapsedMs) * 1000) : stats.nodes,
    depthReached,
  };
}

export function analyzePosition(
  input: string | Chess,
  maxTimeMs: number,
  config: SearchConfig = MODIFIED_CONFIG,
): { fen: string; best: { from: string; to: string } | null; moves: ScoredMove[]; stats: PositionStats } {
  // Accept either a bare FEN (older callers / benchmarks) or a live Chess
  // instance. A Chess instance carries repetition history, so draw-aware
  // search and the history-sensitive TT key actually work — a FEN cannot.
  const game = typeof input === 'string' ? new Chess(input) : input;
  const fen = game.fen();
  const startedAt = monotonicNow();
  const tt = config.useTT ? new TranspositionTable() : null;
  const stats: SearchStats = { nodes: 0 };
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) {
    return { fen, best: null, moves: [], stats: { nodes: 0, elapsedMs: 0, nps: 0, depthReached: 0 } };
  }
  let scored = moves.map((move) => ({ move, score: -Infinity }));
  let depthReached = 0;
  for (let depth = 1; depth <= ANALYZE_MAX_DEPTH; depth++) {
    const budgetMs = depth <= 2 ? maxTimeMs * 4 : maxTimeMs;
    const iteration: Array<{ move: (typeof moves)[number]; score: number }> = [];
    let aborted = false;
    for (const { move } of scored) {
      game.move(move);
      let raw: number;
      try {
        raw = -negamax(game, depth - 1, -Infinity, Infinity, 1, {
          tt,
          stats,
          ordering: config.ordering,
          quiescenceDepth: QUIESCENCE_DEPTH,
        });
      } finally {
        game.undo();
      }
      if (!Number.isFinite(raw)) {
        aborted = true;
        break;
      }
      iteration.push({ move, score: raw });
      if (depth > 1 && monotonicNow() - startedAt > budgetMs) {
        aborted = true;
        break;
      }
    }
    if (aborted) break;
    depthReached = depth;
    scored = iteration.sort((a, b) => b.score - a.score);
  }
  const valid = scored.filter((e) => Number.isFinite(e.score));
  const positionStats = finalizeStats(stats, startedAt, depthReached);
  if (valid.length === 0) return { fen, best: null, moves: [], stats: positionStats };
  return {
    fen,
    best: { from: valid[0].move.from, to: valid[0].move.to },
    moves: valid.map((e) => ({
      from: e.move.from,
      to: e.move.to,
      san: e.move.san,
      promotion: e.move.promotion,
      score: e.score,
    })),
    stats: positionStats,
  };
}

/**
 * Fixed-depth root search: every move searched to exactly `depth` with a full
 * window. Used by benchmarks to compare node counts at identical depth —
 * unlike budgeted `analyzePosition`, this isolates pruning power from the
 * clock. Deterministic for a given config.
 */
export function searchFixedDepth(
  fen: string,
  depth: number,
  config: SearchConfig,
): { best: { from: string; to: string } | null; score: number | null; nodes: number } {
  const game = new Chess(fen);
  const tt = config.useTT ? new TranspositionTable() : null;
  const stats: SearchStats = { nodes: 0 };
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) return { best: null, score: null, nodes: 0 };
  let best: { from: string; to: string } | null = null;
  let bestScore = -Infinity;
  for (const move of moves) {
    game.move(move);
    let raw: number;
    try {
      raw = -negamax(game, depth - 1, -Infinity, Infinity, 1, {
        tt,
        stats,
        ordering: config.ordering,
        quiescenceDepth: QUIESCENCE_DEPTH,
      });
    } finally {
      game.undo();
    }
    if (raw > bestScore) {
      bestScore = raw;
      best = { from: move.from, to: move.to };
    }
  }
  return { best, score: bestScore, nodes: stats.nodes };
}


export type PlayResult = {
  from: string;
  to: string;
  promotion?: string;
  stats: PositionStats;
  depthReached: number;
  iterationCompleted: boolean;
};

export function playSearch(
  input: string | Chess,
  level: number,
  config: SearchConfig = MODIFIED_CONFIG,
  control: SearchControl = {},
): PlayResult | null {
  // Accept a bare FEN or a live Chess instance (see analyzePosition) so the
  // search sees real repetition history when the caller can supply it.
  const game = typeof input === 'string' ? new Chess(input) : input;
  const [maxDepth, noise, blunder] = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))];
  const now = control.now ?? monotonicNow;
  const startedAt = now();
  const searchControl: SearchControl = {
    ...control,
    now,
    deadlineMs: control.deadlineMs ?? startedAt + THINK_BUDGET_MS,
  };
  const tt = config.useTT ? new TranspositionTable() : null;
  const stats: SearchStats = { nodes: 0 };
  const ctx = createContext({
    tt,
    stats,
    ordering: config.ordering,
    quiescenceDepth: QUIESCENCE_DEPTH,
    control: searchControl,
  });
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) return null;
  let scored = moves.map((move) => ({ move, score: -Infinity }));
  let depthReached = 0;
  for (let depth = 1; depth <= maxDepth; depth++) {
    const iteration: Array<{ move: (typeof moves)[number]; score: number }> = [];
    let alpha = -Infinity;
    let aborted = false;
    try {
      checkSearchAbort(ctx);
      for (const { move } of scored) {
        checkSearchAbort(ctx);
        game.move(move);
        const childBeta = alpha === -Infinity ? Infinity : -alpha + 1;
        let raw: number;
        try {
          raw = -negamax(game, depth - 1, -Infinity, childBeta, 1, ctx);
        } finally {
          game.undo();
        }
        checkSearchAbort(ctx);
        iteration.push({ move, score: raw });
        if (raw > alpha) alpha = raw;
      }
    } catch (error) {
      if (error !== SEARCH_ABORT) throw error;
      aborted = true;
    }
    if (aborted) break;
    depthReached = depth;
    scored = iteration
      .map((e) => ({ ...e, score: e.score + (noise > 0 ? (Math.random() * 2 - 1) * noise : 0) }))
      .sort((a, b) => b.score - a.score);
  }
  let chosen = depthReached > 0 ? scored[0].move : moves[0];
  if (depthReached > 0 && blunder > 0 && Math.random() < blunder) {
    const pool = scored.slice(0, Math.max(1, Math.ceil(scored.length / 3)));
    chosen = pool[Math.floor(Math.random() * pool.length)].move;
  }
  return {
    from: chosen.from,
    to: chosen.to,
    promotion: chosen.promotion,
    stats: finalizeStats(stats, startedAt, depthReached, now),
    depthReached,
    iterationCompleted: depthReached > 0,
  };
}
