import { Chess, type Move } from 'chess.js';
import { THINK_BUDGET_MS } from './config';
import { BOT_REGISTRY } from './botRegistry';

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
const PST_KING_END = [
  -50, -30, -20, -20, -20, -20, -30, -50,
  -30, -10, 0, 0, 0, 0, -10, -30,
  -20, 0, 10, 15, 15, 10, 0, -20,
  -20, 0, 15, 20, 20, 15, 0, -20,
  -20, 0, 15, 20, 20, 15, 0, -20,
  -20, 0, 10, 15, 15, 10, 0, -20,
  -30, -10, 0, 0, 0, 0, -10, -30,
  -50, -30, -20, -20, -20, -20, -30, -50,
];
const PSTS: Record<string, number[]> = {
  p: PST_PAWN,
  n: PST_KNIGHT,
  b: PST_BISHOP,
  r: PST_ROOK,
  q: PST_QUEEN,
  k: PST_KING_MID,
};
const PSTS_END: Record<string, number[]> = { ...PSTS, k: PST_KING_END };

const TOTAL_PHASE = 24;
const PHASE_WEIGHTS: Record<string, number> = { n: 1, b: 1, r: 2, q: 4 };
const BISHOP_PAIR_BONUS = 30;
const MOBILITY_WEIGHT = 2;
const DOUBLED_PAWN_PENALTY = 15;
const ISOLATED_PAWN_PENALTY = 12;
const PASSED_PAWN_BONUS = [0, 8, 16, 28, 45, 70, 100, 0];
const OPEN_ROOK_FILE_BONUS = 18;
const SEMI_OPEN_ROOK_FILE_BONUS = 8;
const KING_SHIELD_BONUS = 12;
const KING_OPEN_FILE_PENALTY = 8;
const ENDGAME_KING_ACTIVITY = 4;
const ENDGAME_KING_SUPPORT = 6;
const OPPOSITION_BONUS = 16;

type EvaluationSquare = { type: string; color: 'w' | 'b' } | null;
type EvaluationBoard = EvaluationSquare[][];

function insideBoard(rank: number, file: number): boolean {
  return rank >= 0 && rank < 8 && file >= 0 && file < 8;
}

function addSigned(score: { value: number }, color: 'w' | 'b', amount: number): void {
  score.value += color === 'w' ? amount : -amount;
}

function findKing(board: EvaluationBoard, color: 'w' | 'b'): { rank: number; file: number } | null {
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      if (board[rank][file]?.type === 'k' && board[rank][file]?.color === color) return { rank, file };
    }
  }
  return null;
}

function isPassedPawn(board: EvaluationBoard, rank: number, file: number, color: 'w' | 'b'): boolean {
  const enemy = color === 'w' ? 'b' : 'w';
  const direction = color === 'w' ? -1 : 1;
  for (let nextRank = rank + direction; nextRank >= 0 && nextRank < 8; nextRank += direction) {
    for (let nextFile = Math.max(0, file - 1); nextFile <= Math.min(7, file + 1); nextFile++) {
      if (board[nextRank][nextFile]?.type === 'p' && board[nextRank][nextFile]?.color === enemy) return false;
    }
  }
  return true;
}

function mobilityFor(board: EvaluationBoard, color: 'w' | 'b'): number {
  let mobility = 0;
  const knightSteps = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  const kingSteps = [
    [-1, -1], [-1, 0], [-1, 1], [0, -1],
    [0, 1], [1, -1], [1, 0], [1, 1],
  ];
  const rayDirections: Record<string, number[][]> = {
    b: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
    r: [[-1, 0], [1, 0], [0, -1], [0, 1]],
    q: [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]],
  };

  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const piece = board[rank][file];
      if (!piece || piece.color !== color) continue;
      if (piece.type === 'p') {
        const direction = color === 'w' ? -1 : 1;
        const nextRank = rank + direction;
        if (insideBoard(nextRank, file) && !board[nextRank][file]) mobility++;
        for (const fileDelta of [-1, 1]) {
          const targetFile = file + fileDelta;
          const target = insideBoard(nextRank, targetFile) ? board[nextRank][targetFile] : null;
          if (target && target.color !== color) mobility++;
        }
        continue;
      }

      const steps = piece.type === 'n' ? knightSteps : piece.type === 'k' ? kingSteps : null;
      if (steps) {
        for (const [rankDelta, fileDelta] of steps) {
          const targetRank = rank + rankDelta;
          const targetFile = file + fileDelta;
          if (insideBoard(targetRank, targetFile) && board[targetRank][targetFile]?.color !== color) mobility++;
        }
        continue;
      }

      for (const [rankDelta, fileDelta] of rayDirections[piece.type] ?? []) {
        for (let distance = 1; distance < 8; distance++) {
          const targetRank = rank + rankDelta * distance;
          const targetFile = file + fileDelta * distance;
          if (!insideBoard(targetRank, targetFile)) break;
          const target = board[targetRank][targetFile];
          if (!target) {
            mobility++;
            continue;
          }
          if (target.color !== color) mobility++;
          break;
        }
      }
    }
  }
  return mobility;
}

function pawnStructureScore(board: EvaluationBoard): number {
  const pawnFiles: Record<'w' | 'b', number[]> = { w: Array(8).fill(0), b: Array(8).fill(0) };
  const pawns: Array<{ rank: number; file: number; color: 'w' | 'b' }> = [];
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const piece = board[rank][file];
      if (piece?.type !== 'p') continue;
      pawnFiles[piece.color][file]++;
      pawns.push({ rank, file, color: piece.color });
    }
  }

  const score = { value: 0 };
  for (const pawn of pawns) {
    const friendlyFiles = pawnFiles[pawn.color];
    if (friendlyFiles[pawn.file] > 1) addSigned(score, pawn.color, -DOUBLED_PAWN_PENALTY);
    const hasNeighbour = (pawn.file > 0 && friendlyFiles[pawn.file - 1] > 0) ||
      (pawn.file < 7 && friendlyFiles[pawn.file + 1] > 0);
    if (!hasNeighbour) addSigned(score, pawn.color, -ISOLATED_PAWN_PENALTY);

    if (isPassedPawn(board, pawn.rank, pawn.file, pawn.color)) {
      const advancement = pawn.color === 'w' ? 6 - pawn.rank : pawn.rank - 1;
      addSigned(score, pawn.color, PASSED_PAWN_BONUS[Math.max(0, Math.min(6, advancement))]);
    }
  }
  return score.value;
}

function endgameScore(board: EvaluationBoard, turn: 'w' | 'b', phase: number): number {
  const endgameWeight = TOTAL_PHASE - phase;
  if (endgameWeight <= 0) return 0;

  const whiteKing = findKing(board, 'w');
  const blackKing = findKing(board, 'b');
  if (!whiteKing || !blackKing) return 0;

  const score = { value: 0 };
  const whiteCenterDistance = Math.abs(whiteKing.rank * 2 - 7) + Math.abs(whiteKing.file * 2 - 7);
  const blackCenterDistance = Math.abs(blackKing.rank * 2 - 7) + Math.abs(blackKing.file * 2 - 7);
  score.value += (blackCenterDistance - whiteCenterDistance) * ENDGAME_KING_ACTIVITY;

  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const pawn = board[rank][file];
      if (pawn?.type !== 'p' || !isPassedPawn(board, rank, file, pawn.color)) continue;
      const ownKing = pawn.color === 'w' ? whiteKing : blackKing;
      const enemyKing = pawn.color === 'w' ? blackKing : whiteKing;
      const ownDistance = Math.max(Math.abs(ownKing.rank - rank), Math.abs(ownKing.file - file));
      const enemyDistance = Math.max(Math.abs(enemyKing.rank - rank), Math.abs(enemyKing.file - file));
      addSigned(score, pawn.color, (enemyDistance - ownDistance) * ENDGAME_KING_SUPPORT);
    }
  }

  const sameFile = whiteKing.file === blackKing.file;
  const sameRank = whiteKing.rank === blackKing.rank;
  const kingDistance = Math.max(
    Math.abs(whiteKing.rank - blackKing.rank),
    Math.abs(whiteKing.file - blackKing.file),
  );
  if ((sameFile || sameRank) && kingDistance === 2) {
    addSigned(score, turn === 'w' ? 'b' : 'w', OPPOSITION_BONUS);
  }

  return Math.round((score.value * endgameWeight) / TOTAL_PHASE);
}

function rookFileScore(board: EvaluationBoard): number {
  const filePawns = Array.from({ length: 8 }, (_, file) =>
    board.some((row) => row[file]?.type === 'p'),
  );
  const score = { value: 0 };
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const piece = board[rank][file];
      if (piece?.type !== 'r') continue;
      if (!filePawns[file]) addSigned(score, piece.color, OPEN_ROOK_FILE_BONUS);
      else if (!board.some((row) => row[file]?.type === 'p' && row[file]?.color === piece.color)) {
        addSigned(score, piece.color, SEMI_OPEN_ROOK_FILE_BONUS);
      }
    }
  }
  return score.value;
}

function kingSafetyScore(board: EvaluationBoard): number {
  const score = { value: 0 };
  for (const color of ['w', 'b'] as const) {
    let kingRank = -1;
    let kingFile = -1;
    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        if (board[rank][file]?.type === 'k' && board[rank][file]?.color === color) {
          kingRank = rank;
          kingFile = file;
        }
      }
    }
    if (kingRank < 0) continue;
    const direction = color === 'w' ? -1 : 1;
    let shield = 0;
    for (const fileDelta of [-1, 0, 1]) {
      const file = kingFile + fileDelta;
      const rank = kingRank + direction;
      if (insideBoard(rank, file) && board[rank][file]?.type === 'p' && board[rank][file]?.color === color) shield++;
    }
    addSigned(score, color, shield * KING_SHIELD_BONUS - (3 - shield) * KING_OPEN_FILE_PENALTY);
  }
  return score.value;
}

export function evaluate(game: Chess): number {
  let middlegame = 0;
  let endgame = 0;
  let phase = 0;
  const board = game.board() as EvaluationBoard;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = board[r][f];
      if (!sq) continue;
      const idx = sq.color === 'w' ? r * 8 + f : (7 - r) * 8 + f;
      const middleValue = PIECE_VALUES[sq.type] + (PSTS[sq.type][idx] ?? 0);
      const endValue = PIECE_VALUES[sq.type] + (PSTS_END[sq.type][idx] ?? 0);
      middlegame += sq.color === 'w' ? middleValue : -middleValue;
      endgame += sq.color === 'w' ? endValue : -endValue;
      phase += PHASE_WEIGHTS[sq.type] ?? 0;
    }
  }
  const materialPhase = Math.min(TOTAL_PHASE, phase);
  const tapered = Math.round((middlegame * materialPhase + endgame * (TOTAL_PHASE - materialPhase)) / TOTAL_PHASE);
  let score = tapered;
  let whiteBishops = 0;
  let blackBishops = 0;
  for (const row of board) {
    for (const piece of row) {
      if (piece?.type !== 'b') continue;
      if (piece.color === 'w') whiteBishops++;
      else blackBishops++;
    }
  }
  if (whiteBishops >= 2) score += BISHOP_PAIR_BONUS;
  if (blackBishops >= 2) score -= BISHOP_PAIR_BONUS;
  score += (mobilityFor(board, 'w') - mobilityFor(board, 'b')) * MOBILITY_WEIGHT;
  score += pawnStructureScore(board) + rookFileScore(board);
  score += Math.round((kingSafetyScore(board) * materialPhase) / TOTAL_PHASE);
  score += endgameScore(board, game.turn(), materialPhase);
  return game.turn() === 'w' ? score : -score;
}


// Protected bot configuration — guarded by search.test.ts. Do not change the
// Maximus (level 8) entries without an explicit, separately tested decision.

/** Level: [max depth, centipawn noise, blunder chance]. Index 7 is Maximus. */
export const LEVELS: Array<[number, number, number]> = BOT_REGISTRY.map((bot) => {
  if (!bot.search) throw new Error(`Bot "${bot.id}" is missing its custom search profile.`);
  return [bot.search.maxDepth, bot.search.noiseCp, bot.search.blunderChance] as [number, number, number];
});

/** Coach analysis: depth + time budget per position. */
export const ANALYZE_MAX_DEPTH = 3;
export const ANALYZE_BUDGET_MS = 400;

/** Keep quiescence to a single capture ply so deep searches stay responsive. */
export const QUIESCENCE_DEPTH = 1;
/** Hard safety bound for capture/check-evasion extensions in quiescence. */
export const MAX_QUIESCENCE_PLY = 16;
/** Null move is conservative: two plies are skipped only at non-root nodes. */
export const NULL_MOVE_REDUCTION = 2;
/** Late quiet moves are reduced by one ply, then re-searched when promising. */
export const LMR_REDUCTION = 1;
export const LMR_MIN_DEPTH = 2;
export const LMR_MIN_MOVE_INDEX = 3;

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
  color?: string;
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

const KILLER_MOVE_BONUS = 1_500;
const SECOND_KILLER_MOVE_BONUS = 750;
const HISTORY_MAX = 100_000;

export type HashMove = { from: string; to: string; promotion?: string } | null;

function sameMove(a: OrderableMove, b: HashMove): boolean {
  return (
    !!b && a.from === b.from && a.to === b.to && (a.promotion ?? undefined) === (b.promotion ?? undefined)
  );
}

function moveKey(move: OrderableMove): string {
  return `${move.color ?? ''}:${move.from ?? ''}${move.to ?? ''}${move.promotion ?? ''}`;
}

/** Killer and history tables shared by all iterations of one root search. */
export class MoveOrderingTables {
  private killers = new Map<number, HashMove[]>();
  private history = new Map<string, number>();

  score(move: OrderableMove, ply: number): number {
    const killers = this.killers.get(ply) ?? [];
    const killerIndex = killers.findIndex((killer) => sameMove(move, killer));
    const killerScore = killerIndex === 0 ? KILLER_MOVE_BONUS : killerIndex === 1 ? SECOND_KILLER_MOVE_BONUS : 0;
    return killerScore + (this.history.get(moveKey(move)) ?? 0);
  }

  recordCutoff(move: OrderableMove, ply: number, depth: number): void {
    if (move.captured || move.promotion || move.from === undefined || move.to === undefined) return;

    const existing = this.killers.get(ply) ?? [];
    const next = existing.filter((killer) => !sameMove(move, killer));
    next.unshift({ from: move.from, to: move.to, promotion: move.promotion });
    this.killers.set(ply, next.slice(0, 2));

    const key = moveKey(move);
    const bonus = Math.max(1, depth * depth);
    this.history.set(key, Math.min(HISTORY_MAX, (this.history.get(key) ?? 0) + bonus));
  }

  clear(): void {
    this.killers.clear();
    this.history.clear();
  }
}

export type MoveOrderingOptions = { ply?: number; tables?: MoveOrderingTables | null };

export function orderMoves<T extends OrderableMove>(
  moves: T[],
  hashMove: HashMove,
  mode: OrderingMode,
  options: MoveOrderingOptions = {},
): T[] {
  const ply = options.ply ?? 0;
  const scored =
    mode === 'mvv-lva'
      ? moves.map((m) => ({
          m,
          s: (sameMove(m, hashMove) ? TT_MOVE_BONUS : 0) +
            moveOrderScoreMvvLva(m) +
            (options.tables?.score(m, ply) ?? 0),
        }))
      : moves.map((m) => ({
          m,
          s: (sameMove(m, hashMove) ? TT_MOVE_BONUS : 0) +
            moveOrderScoreLegacy(m) +
            (options.tables?.score(m, ply) ?? 0),
        }));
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

export type SearchStats = {
  nodes: number;
  maxQuiescencePly?: number;
  nullMoveCutoffs?: number;
  reducedMoves?: number;
  reductionResearches?: number;
};

export type SearchControl = {
  /** Absolute deadline in the same time domain as `now`. */
  deadlineMs?: number;
  now?: () => number;
  shouldAbort?: () => boolean;
};

export type SearchContext = {
  tt: TranspositionTable | null;
  orderingTables: MoveOrderingTables | null;
  stats: SearchStats;
  ordering: OrderingMode;
  quiescenceDepth: number;
  control?: SearchControl;
};

export function createContext(opts?: {
  tt?: TranspositionTable | null;
  orderingTables?: MoveOrderingTables | null;
  stats?: SearchStats;
  ordering?: OrderingMode;
  quiescenceDepth?: number;
  control?: SearchControl;
}): SearchContext {
  return {
    tt: opts?.tt ?? null,
    orderingTables: opts?.orderingTables ?? null,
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

function isCheckingMove(move: { san?: string }): boolean {
  return /[+#]$/.test(move.san ?? '');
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
  const forcingMoves = (moves as Array<OrderableMove & { san?: string }>).filter(
    (move) => move.captured || move.promotion || isCheckingMove(move),
  );
  const captures = orderMoves(
    forcingMoves,
    null,
    ctx.ordering,
    { ply, tables: ctx.orderingTables },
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

function hasNonPawnMaterial(game: Chess): boolean {
  return game.board().some((row) => row.some((piece) => piece && ['n', 'b', 'r', 'q'].includes(piece.type)));
}

function makeNullMove(game: Chess): Chess {
  const fields = game.fen().split(' ');
  fields[1] = fields[1] === 'w' ? 'b' : 'w';
  fields[3] = '-';
  fields[4] = String(Number(fields[4] ?? 0) + 1);
  if (fields[1] === 'w') fields[5] = String(Number(fields[5] ?? 1) + 1);
  return new Chess(fields.join(' '));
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

  if (
    depth > NULL_MOVE_REDUCTION &&
    ply > 0 &&
    Number.isFinite(beta) &&
    !game.isCheck() &&
    hasNonPawnMaterial(game)
  ) {
    const nullGame = makeNullMove(game);
    const nullScore = -negamax(
      nullGame,
      depth - 1 - NULL_MOVE_REDUCTION,
      -beta,
      -beta + 1,
      ply + 1,
      ctx,
    );
    if (nullScore >= beta) {
      ctx.stats.nullMoveCutoffs = (ctx.stats.nullMoveCutoffs ?? 0) + 1;
      return nullScore;
    }
  }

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
    { ply, tables: ctx.orderingTables },
  );
  const originalAlpha = alpha;
  let best = -Infinity;
  let bestMove = ordered[0];
  for (let moveIndex = 0; moveIndex < ordered.length; moveIndex++) {
    const move = ordered[moveIndex];
    checkSearchAbort(ctx);
    game.move(move);
    let score: number;
    const isQuiet = !move.captured && !move.promotion && !isCheckingMove(move);
    const reduction = isQuiet && depth >= LMR_MIN_DEPTH && moveIndex >= LMR_MIN_MOVE_INDEX ? LMR_REDUCTION : 0;
    if (reduction > 0) ctx.stats.reducedMoves = (ctx.stats.reducedMoves ?? 0) + 1;
    try {
      if (moveIndex === 0 || !Number.isFinite(alpha)) {
        score = -negamax(game, depth - 1, -beta, -alpha, ply + 1, ctx);
      } else if (reduction > 0) {
        score = -negamax(game, depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, ctx);
        if (score > alpha) {
          ctx.stats.reductionResearches = (ctx.stats.reductionResearches ?? 0) + 1;
          score = -negamax(game, depth - 1, -beta, -alpha, ply + 1, ctx);
        }
      } else {
        score = -negamax(game, depth - 1, -alpha - 1, -alpha, ply + 1, ctx);
        if (score > alpha && score < beta) {
          score = -negamax(game, depth - 1, -beta, -alpha, ply + 1, ctx);
        }
      }
    } finally {
      game.undo();
    }
    if (score > best) {
      best = score;
      bestMove = move;
    }
    if (best > alpha) alpha = best;
    if (alpha >= beta) {
      ctx.orderingTables?.recordCutoff(move, ply, depth);
      break;
    }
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
  control: SearchControl = {},
): { fen: string; best: { from: string; to: string } | null; moves: ScoredMove[]; stats: PositionStats } {
  // Accept either a bare FEN (older callers / benchmarks) or a live Chess
  // instance. A Chess instance carries repetition history, so draw-aware
  // search and the history-sensitive TT key actually work — a FEN cannot.
  const game = typeof input === 'string' ? new Chess(input) : input;
  const fen = game.fen();
  const now = control.now ?? monotonicNow;
  const startedAt = now();
  const budgetMs = Number.isFinite(maxTimeMs) ? Math.max(0, maxTimeMs) : 0;
  const searchControl: SearchControl = {
    ...control,
    now,
    deadlineMs: control.deadlineMs ?? startedAt + budgetMs,
  };
  const tt = config.useTT ? new TranspositionTable() : null;
  const orderingTables = config.ordering === 'mvv-lva' ? new MoveOrderingTables() : null;
  const stats: SearchStats = { nodes: 0 };
  const moves = game.moves({ verbose: true });
  if (moves.length === 0) {
    return { fen, best: null, moves: [], stats: { nodes: 0, elapsedMs: 0, nps: 0, depthReached: 0 } };
  }
  let scored = moves.map((move) => ({ move, score: -Infinity }));
  let depthReached = 0;
  const ctx = createContext({
    tt,
    orderingTables,
    stats,
    ordering: config.ordering,
    quiescenceDepth: QUIESCENCE_DEPTH,
    control: searchControl,
  });
  for (let depth = 1; depth <= ANALYZE_MAX_DEPTH; depth++) {
    let aborted = false;
    try {
      checkSearchAbort(ctx);
      const iteration = searchRootWithAspiration(
        game,
        scored.map(({ move }) => move),
        depth,
        scored[0]?.score ?? NaN,
        ctx,
        depth > 1 ? scored[0]?.move ?? null : null,
      );
      checkSearchAbort(ctx);
      depthReached = depth;
      scored = iteration.moves;
    } catch (error) {
      if (error !== SEARCH_ABORT) throw error;
      aborted = true;
    }
    if (aborted) break;
  }
  const valid = scored.filter((e) => Number.isFinite(e.score));
  const positionStats = finalizeStats(stats, startedAt, depthReached, now);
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
  const orderingTables = config.ordering === 'mvv-lva' ? new MoveOrderingTables() : null;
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
        orderingTables,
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

type RootIterationResult = {
  moves: Array<{ move: Move; score: number }>;
  best: Move;
  bestScore: number;
};

const ASPIRATION_WINDOW = 50;

function searchRootWithAspiration(
  game: Chess,
  moves: Move[],
  depth: number,
  previousScore: number,
  ctx: SearchContext,
  hashMove: HashMove,
): RootIterationResult {
  if (depth === 1 || !Number.isFinite(previousScore)) {
    return searchRootIteration(game, moves, depth, ctx, -Infinity, Infinity, hashMove);
  }

  const alpha = previousScore - ASPIRATION_WINDOW;
  const beta = previousScore + ASPIRATION_WINDOW;
  const narrowed = searchRootIteration(game, moves, depth, ctx, alpha, beta, hashMove);
  if (narrowed.bestScore > alpha && narrowed.bestScore < beta) return narrowed;

  return searchRootIteration(game, moves, depth, ctx, -Infinity, Infinity, hashMove);
}

/** Root PVS pass. Aspiration callers repeat this with a full window on failure. */
function searchRootIteration(
  game: Chess,
  moves: Move[],
  depth: number,
  ctx: SearchContext,
  alpha: number,
  beta: number,
  hashMove: HashMove,
): RootIterationResult {
  const ordered = orderMoves(moves, hashMove, ctx.ordering, { ply: 0, tables: ctx.orderingTables });
  const scored: Array<{ move: Move; score: number }> = [];
  let localAlpha = alpha;
  let best = ordered[0];
  let bestScore = -Infinity;

  for (let moveIndex = 0; moveIndex < ordered.length; moveIndex++) {
    const move = ordered[moveIndex];
    checkSearchAbort(ctx);
    game.move(move);
    let score: number;
    try {
      if (game.isCheckmate()) {
        score = MATE_SCORE - MATE_PLY_FACTOR;
      } else if (moveIndex === 0 || !Number.isFinite(localAlpha)) {
        score = -negamax(game, depth - 1, -beta, -localAlpha, 1, ctx);
      } else {
        score = -negamax(game, depth - 1, -localAlpha - 1, -localAlpha, 1, ctx);
        if (score > localAlpha && score < beta) {
          score = -negamax(game, depth - 1, -beta, -localAlpha, 1, ctx);
        }
      }
    } finally {
      game.undo();
    }
    checkSearchAbort(ctx);
    scored.push({ move, score });
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
    if (score > localAlpha) localAlpha = score;
    if (bestScore >= MATE_SCORE - MATE_PLY_FACTOR) break;
    if (localAlpha >= beta) break;
  }

  return {
    moves: scored.sort((a, b) => b.score - a.score),
    best,
    bestScore,
  };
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
  const orderingTables = config.ordering === 'mvv-lva' ? new MoveOrderingTables() : null;
  const stats: SearchStats = { nodes: 0 };
  const ctx = createContext({
    tt,
    orderingTables,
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
    let aborted = false;
    try {
      checkSearchAbort(ctx);
      const iteration = searchRootWithAspiration(
        game,
        scored.map(({ move }) => move),
        depth,
        scored[0]?.score ?? NaN,
        ctx,
        depth > 1 ? scored[0]?.move ?? null : null,
      );
      checkSearchAbort(ctx);
      depthReached = depth;
      scored = iteration.moves
        .map((entry) => ({
          ...entry,
          score: entry.score + (noise > 0 ? (Math.random() * 2 - 1) * noise : 0),
        }))
        .sort((a, b) => b.score - a.score);
    } catch (error) {
      if (error !== SEARCH_ABORT) throw error;
      aborted = true;
    }
    if (aborted) break;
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
