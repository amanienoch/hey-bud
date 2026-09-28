import { Chess } from 'chess.js';

const PIECE_VALUES: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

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

function evaluate(game: Chess): number {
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

function moveOrderScore(move: { captured?: string; promotion?: string }): number {
  let score = 0;
  if (move.captured) score += 10 * PIECE_VALUES[move.captured];
  if (move.promotion) score += PIECE_VALUES[move.promotion];
  return score;
}

function quiesce(
  game: Chess,
  alpha: number,
  beta: number,
  qdepth: number,
  generatedMoves?: ReturnType<Chess['moves']>,
): number {
  const standPat = evaluate(game);
  if (qdepth === 0) return standPat;
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  // Reuse the caller's move list when available (negamax already generated
  // it for the mate/draw checks) — pure performance, identical results.
  const captures = (generatedMoves ?? game.moves({ verbose: true }))
    .filter((m) => m.captured)
    .sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
  for (const move of captures) {
    game.move(move);
    const score = -quiesce(game, -beta, -alpha, qdepth - 1);
    game.undo();
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

// chess.js move generation is expensive — keep quiescence to a single
// capture ply so deep searches stay responsive.
const QUIESCENCE_DEPTH = 1;

function negamax(game: Chess, depth: number, alpha: number, beta: number, ply: number): number {
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) {
    // Standard mate convention: the mated side is worse the SOONER it is
    // mated (-99000 + ply*10 approaches 0 as ply grows), so the mating side
    // always prefers the fastest mate and "the mating move is best" holds at
    // any depth. The old (-99000 - ply*10) sign inverted this and made
    // slower mates outrank mate-in-1 at depth 3.
    return game.isCheck() ? -99000 + ply * 10 : 0;
  }
  if (game.isDraw()) return 0;
  if (depth === 0) return quiesce(game, alpha, beta, QUIESCENCE_DEPTH, moves);
  moves.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
  let best = -Infinity;
  for (const move of moves) {
    game.move(move);
    const score = -negamax(game, depth - 1, -beta, -alpha, ply + 1);
    game.undo();
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

// Level: [max depth, centipawn noise, blunder chance]
const LEVELS: Array<[number, number, number]> = [
  [1, 180, 0.45],
  [1, 120, 0.3],
  [2, 90, 0.2],
  [2, 60, 0.1],
  [3, 35, 0.05],
  [3, 15, 0],
  [3, 5, 0],
  [3, 0, 0],
];

// Soft think-time budget per level (ms). The search finishes its current
// depth fully and keeps the previous depth's result if it runs out.
const THINK_BUDGET_MS = 1800;

// Coach analysis: depth + time budget per position.
const ANALYZE_MAX_DEPTH = 3;
const ANALYZE_BUDGET_MS = 400;

type PlayRequest = { mode: 'play'; fen: string; level: number };
type AnalyzeRequest = { mode: 'analyze'; fen: string; maxTimeMs?: number };
type RequestMessage = PlayRequest | AnalyzeRequest;

type ScoredMove = { from: string; to: string; san: string; promotion?: string; score: number };

function analyzePosition(fen: string, maxTimeMs: number) {
  const game = new Chess(fen);
  const startedAt = Date.now();
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) return { fen, best: null, moves: [] as ScoredMove[] };

  // Every root move is searched with a FULL alpha-beta window so its stored
  // score is an exact minimax value, never a fail-low/high bound. This is
  // required for trustworthy centipawn-loss grading: bounded scores made
  // blunders look like best moves. Iterative deepening keeps the previous
  // depth's move ordering; an iteration cut short by its time budget is
  // discarded so all returned scores come from one completed depth.
  // Depth 1 always completes. Depth 2 completes whenever physically possible
  // (relaxed runaway guard only): depth-2 exactness is the minimum needed to
  // detect moves that allow mate-in-1, and a strict budget there made results
  // flaky at the completion threshold. The strict budget governs depth-3
  // attempts, which only complete on sparse positions.
  let scored = moves.map((move) => ({ move, score: -Infinity }));
  for (let depth = 1; depth <= ANALYZE_MAX_DEPTH; depth++) {
    const budgetMs = depth <= 2 ? maxTimeMs * 4 : maxTimeMs;
    const iteration: Array<{ move: (typeof moves)[number]; score: number }> = [];
    let aborted = false;
    for (const { move } of scored) {
      game.move(move);
      const raw = -negamax(game, depth - 1, -Infinity, Infinity, 1);
      game.undo();
      if (!Number.isFinite(raw)) {
        aborted = true;
        break;
      }
      iteration.push({ move, score: raw });
      if (depth > 1 && Date.now() - startedAt > budgetMs) {
        aborted = true;
        break;
      }
    }
    if (aborted) break;
    scored = iteration.sort((a, b) => b.score - a.score);
  }

  // Unevaluated candidates never receive a fake score.
  const valid = scored.filter((e) => Number.isFinite(e.score));
  if (valid.length === 0) return { fen, best: null, moves: [] as ScoredMove[] };

  return {
    fen,
    best: { from: valid[0].move.from, to: valid[0].move.to },
    moves: valid.map((e) => ({
      from: e.move.from,
      to: e.move.to,
      san: e.move.san,
      promotion: e.move.promotion,
      score: e.score,
    })) as ScoredMove[],
  };
}

self.onmessage = (event: MessageEvent<RequestMessage>) => {
  const request = event.data;

  if (request.mode === 'analyze') {
    const result = analyzePosition(request.fen, request.maxTimeMs ?? ANALYZE_BUDGET_MS);
    (self as unknown as Worker).postMessage(result);
    return;
  }

  const { fen, level } = request;
  const game = new Chess(fen);
  const [maxDepth, noise, blunder] = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))];
  const startedAt = Date.now();
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) return;

  // Iterative deepening: each depth re-orders moves by the previous
  // depth's scores, which makes alpha-beta pruning effective.
  let scored = moves.map((move) => ({ move, score: -Infinity }));
  for (let depth = 1; depth <= maxDepth; depth++) {
    const iteration: Array<{ move: (typeof moves)[number]; score: number }> = [];
    let alpha = -Infinity;
    let aborted = false;
    for (const { move } of scored) {
      game.move(move);
      const childBeta = alpha === -Infinity ? Infinity : -alpha + 1;
      const raw = -negamax(game, depth - 1, -Infinity, childBeta, 1);
      game.undo();
      iteration.push({ move, score: raw });
      if (raw > alpha) alpha = raw;
      if (Date.now() - startedAt > THINK_BUDGET_MS) {
        aborted = true;
        break;
      }
    }
    if (aborted) break;
    scored = iteration
      .map((e) => ({ ...e, score: e.score + (noise > 0 ? (Math.random() * 2 - 1) * noise : 0) }))
      .sort((a, b) => b.score - a.score);
  }

  let chosen = scored[0].move;
  if (blunder > 0 && Math.random() < blunder) {
    const pool = scored.slice(0, Math.max(1, Math.ceil(scored.length / 3)));
    chosen = pool[Math.floor(Math.random() * pool.length)].move;
  }

  (self as unknown as Worker).postMessage({
    fen,
    from: chosen.from,
    to: chosen.to,
    promotion: chosen.promotion,
  });
};
