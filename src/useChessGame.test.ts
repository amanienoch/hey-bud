import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  positionHistory,
  replayPosition,
  clockSnapshot,
  undoPliesForTurn,
  type PositionInput,
} from './game/core';

/**
 * Position-history truncation for review/exploration — the same logic the
 * hook's `positionHistoryForPly` uses (read live history, take base FEN +
 * first N UCI moves). Tested at the pure-function layer here because the hook
 * itself is a thin wrapper.
 */
function historyForPly(game: Chess, ply: number): PositionInput {
  const hist = game.history({ verbose: true });
  const baseFen = hist.length > 0 ? hist[0].before : game.fen();
  const clamped = Math.max(0, Math.min(ply, hist.length));
  const moves = hist.slice(0, clamped).map((m) => ({
    from: m.from,
    to: m.to,
    ...(m.promotion ? { promotion: m.promotion } : {}),
  }));
  return { baseFen, moves };
}

function gameAfter(...sans: string[]): Chess {
  const g = new Chess();
  for (const san of sans) g.move(san);
  return g;
}

describe('position history truncation (review positions)', () => {
  it('truncates at the reviewed ply, not the live tail', () => {
    const g = gameAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5');
    // Review ply 2 (after 1...e5) — the engine must NOT see the later moves.
    const h = historyForPly(g, 2);
    expect(h.moves).toEqual([
      { from: 'e2', to: 'e4' },
      { from: 'e7', to: 'e5' },
    ]);
    const replayed = replayPosition(h)!;
    expect(replayed.history()).toEqual(['e4', 'e5']);
    expect(replayed.fen()).toBe(gameAfter('e4', 'e5').fen());
  });

  it('ply 0 yields the base position with no moves', () => {
    const g = gameAfter('e4', 'e5');
    const h = historyForPly(g, 0);
    expect(h.moves).toEqual([]);
    expect(replayPosition(h)!.fen()).toBe(new Chess().fen());
  });

  it('clamps out-of-range ply to the live end', () => {
    const g = gameAfter('e4', 'e5');
    const h = historyForPly(g, 99);
    expect(h.moves.length).toBe(2);
    expect(replayPosition(h)!.fen()).toBe(g.fen());
  });
});

describe('full-line history preserves repetition across the whole game', () => {
  it('replayed game keeps threefold that a bare fen() loses', () => {
    const g = gameAfter('Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8');
    expect(g.isThreefoldRepetition()).toBe(true);
    const replayed = replayPosition(positionHistory(g))!;
    expect(replayed.isThreefoldRepetition()).toBe(true);
    expect(replayed.fen()).toBe(g.fen());
  });
});

describe('clock snapshot for a future dispatch', () => {
  it('exposes both remaining ms for a timed game', () => {
    const s = clockSnapshot({ w: 480_000, b: 421_000 }, 10);
    expect(s).toEqual({ whiteMs: 480_000, blackMs: 421_000, timed: true });
  });
  it('reports an untimed game without crashing', () => {
    const s = clockSnapshot({ w: 0, b: 0 }, null);
    expect(s.timed).toBe(false);
  });
});

describe('undo target color', () => {
  const colors = (...sans: string[]) =>
    gameAfter(...sans).history({ verbose: true }).map((m) => m.color);

  it('engine-as-White: human Black takes back to their own turn', () => {
    // Engine e4, human e5 -> undo returns to Black-to-move (1 ply back).
    expect(undoPliesForTurn(colors('e4', 'e5'), 'b')).toBe(1);
    // Engine e4, human e5, engine Nf3 -> undo 2 returns to Black-to-move.
    expect(undoPliesForTurn(colors('e4', 'e5', 'Nf3'), 'b')).toBe(2);
  });

  it('human-as-White: takes back human move + engine reply as a pair', () => {
    expect(undoPliesForTurn(colors('e4', 'e5', 'Nf3', 'Nc6'), 'w')).toBe(2);
    expect(undoPliesForTurn(colors('e4', 'e5', 'Nf3'), 'w')).toBe(1);
  });

  it('documented edge: engine-as-White opens, human Black undoes before replying', () => {
    // Engine played e4 (White); human Black has NOT yet moved. history=['w'].
    // undoPliesForTurn finds no 'b' mover, so it returns history.length (1):
    // undoing removes the engine's opening move and returns to the start, where
    // it is White to move — meaning the engine is free to open AGAIN. This is
    // the existing UX and is preserved intentionally: undoing before your first
    // reply effectively asks for a different opening. Documented via the test.
    expect(undoPliesForTurn(colors('e4'), 'b')).toBe(1);
  });
});
