import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { UciMove } from './game/core';

/**
 * Free Board Exploration — pure, UI-free state machine.
 *
 * Exploration is a disposable sandbox branched from a single review position.
 * It never touches the live game (`useChessGame`), PGN, saved history, clocks
 * or coach analysis. All transitions are pure: given a state + a move attempt
 * they return a new state (or the same state when the move is illegal).
 */

export type ExplorationState = {
  /** Exact FEN the user branched from (reset target + exit anchor). */
  startFen: string;
  /** Review ply (`effectivePly`) the user branched from (exit anchor). */
  startPly: number;
  /** Current exploratory FEN. */
  fen: string;
  /** SAN list of the experimental variation from `startFen` (display). */
  variation: string[];
  /** UCI list of the experimental variation (engine-facing, parallel to `variation`). */
  variationUci: UciMove[];
  /** Last exploratory move for board highlighting. */
  lastMove: { from: Square; to: Square } | null;
  /** Terminal status of the exploratory position, if any. */
  terminal: 'checkmate' | 'stalemate' | 'draw' | null;
};

export function createExploration(startFen: string, startPly: number): ExplorationState {
  // Validate early so callers never hold an unusable sandbox.
  const fen = new Chess(startFen).fen();
  return {
    startFen: fen,
    startPly,
    fen,
    variation: [],
    variationUci: [],
    lastMove: null,
    terminal: terminalOf(fen),
  };
}

export function turnOf(fen: string): 'w' | 'b' {
  return new Chess(fen).turn();
}

export function movesForSquare(
  fen: string,
  square: Square,
): Array<{ to: Square; captured?: string; promotion?: string }> {
  try {
    return new Chess(fen).moves({ square, verbose: true }).map((m) => ({
      to: m.to,
      captured: m.captured,
      promotion: m.promotion,
    }));
  } catch {
    return [];
  }
}

export function isPromotionMove(fen: string, from: Square, to: Square): boolean {
  try {
    return new Chess(fen)
      .moves({ square: from, verbose: true })
      .some((m) => m.to === to && m.promotion);
  } catch {
    return false;
  }
}

function terminalOf(fen: string): ExplorationState['terminal'] {
  try {
    const board = new Chess(fen);
    if (board.isCheckmate()) return 'checkmate';
    if (board.isStalemate()) return 'stalemate';
    if (board.isDraw()) return 'draw';
    return null;
  } catch {
    return null;
  }
}

/**
 * Attempts one exploratory move. Legal moves return a NEW state with the
 * variation extended; illegal moves return the SAME state reference so
 * callers can detect rejection with `next === prev`.
 */
export function applyExplorationMove(
  prev: ExplorationState,
  from: Square,
  to: Square,
  promotion?: PieceSymbol,
): ExplorationState {
  let board: Chess;
  try {
    board = new Chess(prev.fen);
  } catch {
    return prev;
  }
  try {
    const move = board.move({ from, to, promotion });
    return {
      ...prev,
      fen: board.fen(),
      variation: [...prev.variation, move.san],
      variationUci: [
        ...prev.variationUci,
        { from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) },
      ],
      lastMove: { from: move.from, to: move.to },
      terminal: terminalOf(board.fen()),
    };
  } catch {
    return prev; // illegal — piece stays where it was
  }
}

/** Returns to the exact branching position and clears the variation. */
export function resetExploration(prev: ExplorationState): ExplorationState {
  return {
    ...prev,
    fen: prev.startFen,
    variation: [],
    variationUci: [],
    lastMove: null,
    terminal: terminalOf(prev.startFen),
  };
}

/** Takes back the last exploratory move, rebuilding from the branch point. */
export function takebackExploration(prev: ExplorationState): ExplorationState {
  if (prev.variation.length === 0) return prev;
  const variation = prev.variation.slice(0, -1);
  const variationUci = prev.variationUci.slice(0, -1);
  const board = new Chess(prev.startFen);
  for (const san of variation) board.move(san);
  const history = board.history({ verbose: true });
  const last = history[history.length - 1];
  return {
    ...prev,
    fen: board.fen(),
    variation,
    variationUci,
    lastMove: last ? { from: last.from, to: last.to } : null,
    terminal: terminalOf(board.fen()),
  };
}

/**
 * Engine-facing position history for the sandbox: the branch FEN is the base
 * and `variationUci` is the played line. Replaying it reproduces `fen` plus
 * the in-sandbox repetition history. This is what a future Coach/exploration
 * analysis request would send.
 */
export function explorationPositionInput(prev: ExplorationState): {
  baseFen: string;
  moves: UciMove[];
} {
  return { baseFen: prev.startFen, moves: prev.variationUci };
}
