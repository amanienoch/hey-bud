import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import { playSearch, MODIFIED_CONFIG } from './search';
import { positionHistory, replayPosition } from '../game/core';

/**
 * Phase 0 — the engine must be able to move for EITHER color, and it must see
 * the real move history (repetition) rather than a bare FEN. These tests
 * exercise the exact path the worker now uses: reconstruct a Chess from
 * { baseFen, moves } via replayPosition, then search the live instance.
 */

function historyAfter(...sans: string[]) {
  const g = new Chess();
  for (const san of sans) g.move(san);
  return positionHistory(g);
}

describe('engine plays both colors', () => {
  it('produces a legal White move when it is White to move (engine opens)', () => {
    // Engine as White on the very first ply — the human-as-Black scenario.
    const res = playSearch(new Chess(), 8, MODIFIED_CONFIG);
    expect(res).not.toBeNull();
    const legal = new Chess().moves({ verbose: true });
    expect(legal.some((m) => m.from === res!.from && m.to === res!.to)).toBe(true);
    // White move is on rank/file White controls (sanity: not a black piece move).
    expect(['a2','b2','c2','d2','e2','f2','g2','h2','b1','g1']).toContain(res!.from);
  });

  it('produces a legal Black move when it is Black to move (engine replies)', () => {
    const g = new Chess();
    g.move('e4');
    const res = playSearch(g, 8, MODIFIED_CONFIG);
    expect(res).not.toBeNull();
    const legal = g.moves({ verbose: true });
    expect(legal.some((m) => m.from === res!.from && m.to === res!.to)).toBe(true);
    // It must be a Black-piece origin square (rank 7/8 or a black minor piece).
    expect(res!.from[1] === '7' || res!.from[1] === '8').toBe(true);
  });
});

describe('history-aware search', () => {
  it('replays base+uci so repetition state reaches the search', () => {
    // A position one knight-move away from threefold — replayed, the engine
    // must perceive the repetition; from a bare fen() it cannot.
    const input = historyAfter('Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8');
    const game = replayPosition(input)!;
    expect(game.isThreefoldRepetition()).toBe(true);
    // playSearch accepts the live instance (not game.fen()) and returns a legal
    // move or null without throwing on the repeated position.
    const res = playSearch(game, 1, MODIFIED_CONFIG);
    expect(res === null || typeof res.from === 'string').toBe(true);
  });

  it('replayPosition rebuilds an identical position for both colors and promotions', () => {
    for (const sans of [
      ['e4', 'e5'],
      ['d4', 'Nf6', 'c4', 'e6'],
      ['e4', 'c5', 'Nf3', 'd6'],
    ]) {
      const live = new Chess();
      for (const san of sans) live.move(san);
      const rebuilt = replayPosition(positionHistory(live))!;
      expect(rebuilt.fen()).toBe(live.fen());
      expect(rebuilt.turn()).toBe(live.turn());
    }

    // Promotion round-trips through the history input.
    const promo = new Chess('8/P7/8/8/8/8/8/K6k w - - 0 1');
    promo.move('a8=Q');
    const rebuilt = replayPosition(positionHistory(promo))!;
    expect(rebuilt.fen()).toBe(promo.fen());
    expect(rebuilt.get('a8')).toEqual({ type: 'q', color: 'w' });
  });
});
