import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import { resolveGame } from './chessEngine.worker';
import { positionHistory } from '../game/core';
import type { PositionInput } from '../game/core';

/**
 * Phase 0.1 Issue A — `resolveGame` (the function the worker's handler calls)
 * must distinguish:
 *   (1) no history -> legacy new Chess(fen),
 *   (2) valid+matching history -> replayed Chess (repetition preserved),
 *   (3) invalid history -> controlled error (never a fake move),
 *   (4) valid-but-mismatched history -> controlled error (never a wrong board).
 */

function historyAfter(...sans: string[]): PositionInput {
  const g = new Chess();
  for (const san of sans) g.move(san);
  return positionHistory(g);
}

const START_FEN = new Chess().fen();

describe('resolveGame — legacy path (no history)', () => {
  it('constructs from FEN when history is absent or undefined', () => {
    const res = resolveGame(START_FEN, undefined);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.game.fen()).toBe(START_FEN);
  });
});

describe('resolveGame — valid + matching history', () => {
  it('replays baseFen+moves to exactly the requested FEN', () => {
    const g = new Chess();
    g.move('e4'); g.move('e5'); g.move('Nf3');
    const res = resolveGame(g.fen(), positionHistory(g));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.game.fen()).toBe(g.fen());
  });

  it('preserves threefold repetition that a bare FEN drops', () => {
    const g = new Chess();
    for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) g.move(san);
    expect(g.isThreefoldRepetition()).toBe(true);
    const res = resolveGame(g.fen(), positionHistory(g));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.game.isThreefoldRepetition()).toBe(true);
      expect(res.game.fen()).toBe(g.fen());
    }
  });

  it('replays a custom-FEN (SetUp) base correctly', () => {
    const base = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const history: PositionInput = {
      baseFen: base,
      moves: [{ from: 'e1', to: 'g1' }, { from: 'e8', to: 'c8' }],
    };
    const expected = new Chess(base);
    expected.move({ from: 'e1', to: 'g1' });
    expected.move({ from: 'e8', to: 'c8' });
    const res = resolveGame(expected.fen(), history);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.game.fen()).toBe(expected.fen());
  });
});

describe('resolveGame — invalid history (controlled error)', () => {
  it('rejects a malformed base FEN', () => {
    const res = resolveGame(START_FEN, { baseFen: 'not-a-fen', moves: [] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('invalid-history');
  });

  it('rejects an illegal UCI move sequence', () => {
    const res = resolveGame(START_FEN, {
      baseFen: START_FEN,
      moves: [{ from: 'e2', to: 'e5' }],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('invalid-history');
  });

  it('rejects a move for the wrong side to move', () => {
    const res = resolveGame(START_FEN, {
      baseFen: START_FEN,
      moves: [{ from: 'e7', to: 'e5' }],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('invalid-history');
  });
});

describe('resolveGame — valid but mismatched history (controlled error)', () => {
  it('rejects history that reconstructs a different position than the fen', () => {
    const res = resolveGame(new Chess().fen(), historyAfter('e4', 'e5'));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('history-mismatch');
  });

  it('rejects when the fen is one move ahead of the history', () => {
    const g2 = new Chess();
    g2.move('e4'); g2.move('e5');
    const res = resolveGame(g2.fen(), historyAfter('e4'));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('history-mismatch');
  });

  it('a rejected request yields no game — nothing to search', () => {
    const res = resolveGame(START_FEN, { baseFen: 'bad', moves: [] });
    expect(res.ok).toBe(false);
    expect('game' in res).toBe(false);
  });
});
