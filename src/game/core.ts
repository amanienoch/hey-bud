import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';

/**
 * Phase 0 game foundations — pure, UI-free helpers shared by the game hook,
 * the engine workers, and tests. Nothing here holds game state; every function
 * is a pure transformation over values the caller already has.
 *
 * Three Phase 0 concerns live here so they can be unit-tested without React:
 *  - Color ownership (who is human vs engine).
 *  - Position-history representation ({ baseFen, uciMoves }) — the future
 *    engine protocol format. It is deliberately UCI/long-algebraic, not SAN.
 *  - Clock snapshot — the value a future engine adapter reads at dispatch.
 */

/** The side a player controls. In human-vs-engine, exactly one color is the engine. */
export type Side = 'human' | 'engine' | 'none';

export function opposite(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

/**
 * A long-algebraic (UCI) move. `promotion` is the chess.js PieceSymbol
 * ('q' | 'r' | 'b' | 'n'), matching the existing worker/board conventions.
 */
export type UciMove = {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
};

/**
 * Reconstructable position history. `baseFen` is the authoritative position
 * before `uciMoves[0]` (the start FEN, or the SetUp/FEN header of a loaded
 * PGN). Replaying `uciMoves` on `new Chess(baseFen)` reproduces the live
 * position — including repetition history, which a bare FEN cannot carry.
 */
export type PositionInput = {
  baseFen: string;
  moves: UciMove[];
};

/**
 * Build the position-history input for the CURRENT position of `game`.
 *
 * The base FEN comes from `history[0].before`, which chess.js sets correctly
 * for both fresh games and PGN-loaded games (it equals the SetUp/FEN header).
 * Moves are emitted in UCI from/to/promotion form — never SAN.
 */
export function positionHistory(game: Chess): PositionInput {
  const history = game.history({ verbose: true });
  const baseFen = history.length > 0 ? history[0].before : game.fen();
  const moves: UciMove[] = history.map((m) => ({
    from: m.from,
    to: m.to,
    ...(m.promotion ? { promotion: m.promotion } : {}),
  }));
  return { baseFen, moves };
}

/**
 * Replay a PositionInput onto a fresh Chess instance. Returns null if the
 * input is malformed (bad base FEN or an illegal move in the sequence).
 */
export function replayPosition(input: PositionInput): Chess | null {
  let game: Chess;
  try {
    game = new Chess(input.baseFen);
  } catch {
    return null;
  }
  try {
    for (const m of input.moves) {
      game.move({ from: m.from, to: m.to, promotion: m.promotion });
    }
    return game;
  } catch {
    return null;
  }
}

/**
 * A point-in-time clock read for a future engine dispatch. `null` for an
 * untimed (unlimited) game. Increment is intentionally absent — Phase 0 keeps
 * the existing flat-base clock model and postpones increment controls.
 */
export type ClockSnapshot = {
  whiteMs: number | null;
  blackMs: number | null;
  timed: boolean;
};

/**
 * Read the current clock as a dispatch-ready snapshot. Pass the hook's
 * `clocks` ({ w, b }) and `startMinutes`; returns `timed:false` with nulls
 * when the game is unlimited so a caller never has to special-case it.
 */
export function clockSnapshot(
  clocks: { w: number; b: number },
  startMinutes: number | null,
): ClockSnapshot {
  if (startMinutes === null) {
    return { whiteMs: null, blackMs: null, timed: false };
  }
  return { whiteMs: clocks.w, blackMs: clocks.b, timed: true };
}

/**
 * How many plies `undo` should take back so that it is `moverColor`'s turn
 * again (i.e. so the human may replay their move) without skipping the
 * engine's reply.
 *
 * In human-vs-engine the natural unit is a full move pair: undo the engine's
 * reply AND the human's own move. This collapses to a single ply when the
 * human has just moved and the engine has not yet replied, and to the full
 * pair once it has. At the start of a game it returns whatever plies exist.
 *
 * `history` is the array of REAL mover colors per ply (`move.color`), not a
 * parity guess. Using the actual mover colors is what makes this correct for
 * custom-FEN games that begin with Black to move — a position such as
 * `8/8/8/8/8/8/4k3/4K3 b - - 0 1` starts on Black, so "even ply = White" is
 * false there. The side to move after undoing `k` plies is the color that
 * played ply `n-k` (undoing a move returns the board to that mover's turn).
 *
 * Returns the number of plies to undo (>= 0, or history.length to take back to
 * the start when the mover color never comes up).
 */
export function undoPliesForTurn(history: Color[], moverColor: Color): number {
  const n = history.length;
  if (n === 0) return 0;
  for (let k = 1; k <= n; k++) {
    const moverIdx = n - k; // ply index whose mover gets the turn after k undos
    if (history[moverIdx] === moverColor) return k;
  }
  return n;
}

/**
 * Whether `side` may move pieces of `pieceColor` right now.
 * `side` describes the seat; human-vs-human reports 'human' for both colors.
 */
export function canMovePiece(side: Side, pieceColor: Color, activeTurn: Color): boolean {
  return side === 'human' && pieceColor === activeTurn;
}
