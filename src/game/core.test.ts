import { describe, it, expect } from 'vitest';
import { Chess, type Color } from 'chess.js';
import {
  opposite,
  positionHistory,
  replayPosition,
  clockSnapshot,
  undoPliesForTurn,
  canMovePiece,
  type UciMove,
} from './core';

function gameAfter(...sans: string[]): Chess {
  const g = new Chess();
  for (const san of sans) g.move(san);
  return g;
}

describe('opposite', () => {
  it('returns the other color', () => {
    expect(opposite('w')).toBe('b');
    expect(opposite('b')).toBe('w');
  });
});

describe('canMovePiece', () => {
  it('lets the human move only their own side to move', () => {
    expect(canMovePiece('human', 'w', 'w')).toBe(true);
    expect(canMovePiece('human', 'b', 'w')).toBe(false); // wrong color
    expect(canMovePiece('human', 'w', 'b')).toBe(false); // not their turn
  });
  it('never lets the engine seat be dragged', () => {
    expect(canMovePiece('engine', 'w', 'w')).toBe(false);
    expect(canMovePiece('engine', 'b', 'b')).toBe(false);
  });
});

describe('positionHistory + replayPosition', () => {
  it('captures the start position as the base with no moves', () => {
    const g = new Chess();
    const h = positionHistory(g);
    expect(h.baseFen).toBe(new Chess().fen());
    expect(h.moves).toEqual([]);
    const r = replayPosition(h)!;
    expect(r.fen()).toBe(g.fen());
  });

  it('replays UCI moves to reproduce the live FEN', () => {
    const g = gameAfter('e4', 'e5', 'Nf3', 'Nc6');
    const h = positionHistory(g);
    expect(h.moves).toEqual([
      { from: 'e2', to: 'e4' },
      { from: 'e7', to: 'e5' },
      { from: 'g1', to: 'f3' },
      { from: 'b8', to: 'c6' },
    ]);
    expect(replayPosition(h)!.fen()).toBe(g.fen());
  });

  it('records promotion in UCI form, not SAN', () => {
    const g = new Chess('8/P7/8/8/8/8/8/K6k w - - 0 1');
    g.move('a8=Q');
    const h = positionHistory(g);
    expect(h.moves).toEqual([{ from: 'a7', to: 'a8', promotion: 'q' }]);
    expect(replayPosition(h)!.fen()).toBe(g.fen());
  });

  it('uses the SetUp/FEN header as the base for PGN-loaded games', () => {
    const base = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const g = new Chess();
    g.loadPgn(`[SetUp "1"]\n[FEN "${base}"]\n\n1. O-O O-O-O`);
    const h = positionHistory(g);
    expect(h.baseFen).toBe(base);
    // O-O is stored as the king move e1g1, not the SAN "O-O".
    expect(h.moves[0]).toEqual({ from: 'e1', to: 'g1' });
    expect(h.moves[1]).toEqual({ from: 'e8', to: 'c8' });
    expect(replayPosition(h)!.fen()).toBe(g.fen());
  });

  it('preserves repetition history that a bare FEN loses', () => {
    const g = gameAfter('Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8');
    expect(g.isThreefoldRepetition()).toBe(true);
    // Reconstructing ONLY from fen() drops the repetition.
    expect(new Chess(g.fen()).isThreefoldRepetition()).toBe(false);
    // Replaying base+uci keeps it.
    expect(replayPosition(positionHistory(g))!.isThreefoldRepetition()).toBe(true);
  });

  it('returns null for an illegal move sequence instead of throwing', () => {
    const bad = { baseFen: new Chess().fen(), moves: [{ from: 'e2', to: 'e5' } as UciMove] };
    expect(replayPosition(bad)).toBeNull();
  });
});

describe('undoPliesForTurn', () => {
  const colors = (...sans: string[]): Color[] =>
    gameAfter(...sans).history({ verbose: true }).map((m) => m.color);

  /** Apply undoPliesForTurn then undo on a real Chess; return the resulting turn. */
  function turnAfterUndo(game: Chess, moverColor: Color): Color {
    const history = game.history({ verbose: true }).map((m) => m.color);
    const plies = undoPliesForTurn(history, moverColor);
    for (let i = 0; i < plies; i++) game.undo();
    return game.turn();
  }

  it('returns 0 for an empty game', () => {
    expect(undoPliesForTurn([], 'w')).toBe(0);
    expect(undoPliesForTurn([], 'b')).toBe(0);
  });

  it('undoes 1 ply right after the human (White) moved, before engine reply', () => {
    expect(undoPliesForTurn(colors('e4'), 'w')).toBe(1);
  });

  it('undoes 2 plies after a complete engine reply (human White)', () => {
    expect(undoPliesForTurn(colors('e4', 'e5', 'Nf3'), 'w')).toBe(1);
    expect(undoPliesForTurn(colors('e4', 'e5', 'Nf3', 'Nc6'), 'w')).toBe(2);
  });

  it('undoes correctly when the engine opened as White (human Black)', () => {
    expect(undoPliesForTurn(colors('e4', 'e5'), 'b')).toBe(1);
    expect(undoPliesForTurn(colors('e4', 'e5', 'Nf3'), 'b')).toBe(2);
  });

  it('takes back to the start when only the engine has moved', () => {
    expect(undoPliesForTurn(colors('e4'), 'b')).toBe(1);
  });

  // --- Verify the ACTUAL turn after undo on real Chess instances ---

  it('restores the human (White) turn after undo — standard start', () => {
    const g = gameAfter('e4', 'e5', 'Nf3', 'Nc6');
    expect(turnAfterUndo(g, 'w')).toBe('w'); // back to White to move (pre-Nf3)
    // And the last remaining move is the engine's Black reply (e5 context).
    expect(g.history().length).toBe(2);
  });

  it('restores the human (Black) turn after undo — standard start', () => {
    const g = gameAfter('e4', 'e5', 'Nf3');
    expect(turnAfterUndo(g, 'b')).toBe('b'); // back to Black to move (pre-e5... wait)
    // After undoing 2 plies (Nf3 + e5) only e4 remains -> Black to move.
    expect(g.history().length).toBe(1);
  });

  it('handles a custom-FEN game that STARTS with Black to move', () => {
    // Black king h1, White king e1, Black to move (kings not adjacent -> legal).
    // Engine=White, human=Black.
    const g = new Chess('8/8/8/8/8/8/8/4K2k b - - 0 1');
    g.move('Kg2'); // Black (human) moves
    g.move('Kd2'); // White (engine) replies
    g.move('Kf3'); // Black (human) moves again
    const history = g.history({ verbose: true }).map((m) => m.color); // ['b','w','b']
    // Human Black wants their move back -> undo 1 ply lands on Black's turn.
    expect(undoPliesForTurn(history, 'b')).toBe(1);
    expect(turnAfterUndo(g, 'b')).toBe('b');
    expect(g.history().length).toBe(2); // Kg2, Kd2 remain; Kf3 undone
  });

  it('handles a custom-FEN Black-start where the human is White', () => {
    const g = new Chess('8/8/8/8/8/8/8/4K2k b - - 0 1');
    g.move('Kg2'); // Black (engine) opens
    g.move('Kd2'); // White (human) replies
    const history = g.history({ verbose: true }).map((m) => m.color); // ['b','w']
    // Human White just moved; undo -> White to move again.
    expect(undoPliesForTurn(history, 'w')).toBe(1);
    expect(turnAfterUndo(g, 'w')).toBe('w');
    expect(g.history().length).toBe(1);
  });

  it('undo right after the human moved on a Black-start custom FEN (no engine reply yet)', () => {
    const g = new Chess('8/8/8/8/8/8/8/4K2k b - - 0 1');
    g.move('Kg2'); // b (engine)
    g.move('Kd2'); // w (human)
    g.move('Kf3'); // b (engine)
    g.move('Kc3'); // w (human) just moved — engine has NOT replied
    const history = g.history({ verbose: true }).map((m) => m.color); // [b,w,b,w]
    // Undo 1 ply removes the human's move -> White (human) to move again.
    expect(undoPliesForTurn(history, 'w')).toBe(1);
    expect(turnAfterUndo(g, 'w')).toBe('w');
    expect(g.history().length).toBe(3);
  });

  it('undo after a complete engine reply on a Black-start custom FEN', () => {
    const g = new Chess('8/8/8/8/8/8/8/4K2k b - - 0 1');
    g.move('Kg2'); // b (engine)
    g.move('Kd2'); // w (human)
    g.move('Kf3'); // b (engine reply)
    const history = g.history({ verbose: true }).map((m) => m.color); // [b,w,b]
    // Human White wants to redo their move -> undo human's move + engine's
    // reply = 2 plies lands on White's turn after the engine's opening Kg2.
    expect(undoPliesForTurn(history, 'w')).toBe(2);
    expect(turnAfterUndo(g, 'w')).toBe('w');
    expect(g.history().length).toBe(1); // only Kg2 (engine open) remains
  });
});

describe('clockSnapshot', () => {
  it('reports both clocks for a timed game', () => {
    expect(clockSnapshot({ w: 600_000, b: 540_000 }, 10)).toEqual({
      whiteMs: 600_000,
      blackMs: 540_000,
      timed: true,
    });
  });

  it('reports nulls and timed:false for an unlimited game', () => {
    const s = clockSnapshot({ w: 0, b: 0 }, null);
    expect(s.timed).toBe(false);
    expect(s.whiteMs).toBeNull();
    expect(s.blackMs).toBeNull();
  });
});
