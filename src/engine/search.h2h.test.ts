import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import { playSearch, BASELINE_CONFIG, MODIFIED_CONFIG } from './search';

/**
 * Head-to-head sanity at level 1 (fast, ~10ms/move): verifies both configs
 * play complete legal games with alternating colors. Full level-8 self-play
 * was measured at ~1.8s/move (the protected 1800ms budget working as
 * designed) — 120 plies exceeds any reasonable test timeout, so level-8 game
 * testing belongs in a manual harness, not CI.
 */
function selfPlay(whiteConfig: typeof BASELINE_CONFIG, blackConfig: typeof BASELINE_CONFIG, maxPlies = 40) {
  const game = new Chess();
  let plies = 0;
  while (!game.isGameOver() && plies < maxPlies) {
    const config = game.turn() === 'w' ? whiteConfig : blackConfig;
    // Level 1 with zeroed randomness for reproducibility.
    const res = playSearch(game.fen(), 1, config);
    if (!res) break;
    game.move({ from: res.from, to: res.to, promotion: res.promotion });
    plies++;
  }
  return { pgn: game.pgn(), plies, over: game.isGameOver() };
}

describe('head-to-head sanity (level 1 vs level 1)', () => {
  it('both configs complete legal games with alternating colors', () => {
    // Level 1 has noise/blunder randomness — fix the RNG for reproducibility.
    const origRandom = Math.random;
    Math.random = () => 0.999;
    try {
      const g1 = selfPlay(BASELINE_CONFIG, MODIFIED_CONFIG);
      const g2 = selfPlay(MODIFIED_CONFIG, BASELINE_CONFIG);
      console.log(`[h2h] baseline-white vs modified-black: ${g1.plies} plies, over=${g1.over}`);
      console.log(`[h2h] modified-white vs baseline-black: ${g2.plies} plies, over=${g2.over}`);
      expect(g1.plies).toBeGreaterThan(0);
      expect(g2.plies).toBeGreaterThan(0);
      for (const { pgn } of [g1, g2]) {
        const replay = new Chess();
        expect(() => replay.loadPgn(pgn)).not.toThrow();
      }
    } finally {
      Math.random = origRandom;
    }
  }, 120000);
});
