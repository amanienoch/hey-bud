import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import { analyzePosition, BASELINE_CONFIG, MODIFIED_CONFIG, type SearchConfig } from './search';

/**
 * Phase 1 benchmark suite — legacy-configuration vs modified comparison.
 * BASELINE_CONFIG is the legacy mode in search.ts, not a historical Git build.
 *
 * Each case is a fixed FEN + fixed budget. `analyzePosition` is fully
 * deterministic (no noise/blunder at analysis level), so best-move and
 * score comparisons are exact, while nodes/elapsed/NPS are
 * machine-dependent and reported as observed on the run machine.
 */

export type BenchCase = { name: string; fen: string; budgetMs: number };

export const BENCH_CASES: BenchCase[] = [
  { name: 'opening/startpos', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', budgetMs: 400 },
  { name: 'opening/italian', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 3 3', budgetMs: 400 },
  { name: 'middlegame/sicilian', fen: 'r1bqkb1r/pp1ppppp/2n2n2/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 4 4', budgetMs: 400 },
  {
    name: 'tactics/scholars-mate',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1',
    budgetMs: 400,
  },
  {
    name: 'tactics/hanging-rook',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1',
    budgetMs: 400,
  },
  { name: 'endgame/kpk', fen: '8/8/4k3/8/3K4/8/3P4/8 w - - 0 1', budgetMs: 400 },
  { name: 'terminal/checkmate', fen: '7k/6Q1/5K2/8/8/8/8/8 b - - 0 1', budgetMs: 400 },
  { name: 'terminal/stalemate', fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', budgetMs: 400 },
];

export type BenchRow = {
  name: string;
  nodes: number;
  elapsedMs: number;
  nps: number;
  depth: number;
  best: string;
  score: number | null;
};

export function runSuite(config: SearchConfig): BenchRow[] {
  return BENCH_CASES.map(({ name, fen, budgetMs }) => {
    const res = analyzePosition(fen, budgetMs, config);
    const top = res.moves[0];
    return {
      name,
      nodes: res.stats.nodes,
      elapsedMs: res.stats.elapsedMs,
      nps: res.stats.nps,
      depth: res.stats.depthReached,
      best: top ? `${top.from}${top.to}${top.promotion ?? ''}` : '-',
      score: top ? top.score : null,
    };
  });
}

describe('fixed-depth correctness check (deterministic)', () => {
  it('both configurations return the same depth-2 score', async () => {
    const { searchFixedDepth, BASELINE_CONFIG, MODIFIED_CONFIG } = await import('./search');
    const fens = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 3 3',
    ];
    for (const fen of fens) {
      const base = searchFixedDepth(fen, 2, BASELINE_CONFIG);
      const mod = searchFixedDepth(fen, 2, MODIFIED_CONFIG);
      console.log(`[bench] depth2 ${fen.slice(0, 24)}… baseline=${base.nodes} modified=${mod.nodes}`);
      expect(mod.score).toBe(base.score);
    }
  }, 60000);
});

describe('engine benchmark (baseline vs modified)', () => {
  it('records metrics without treating timing variation as failure', () => {
    const base = runSuite(BASELINE_CONFIG);
    const mod = runSuite(MODIFIED_CONFIG);
    expect(mod.length).toBe(base.length);
    expect(BENCH_CASES.find((test) => test.name === 'terminal/checkmate')?.fen).not.toBe(
      BENCH_CASES.find((test) => test.name === 'terminal/stalemate')?.fen,
    );
    expect(new Chess(BENCH_CASES.find((test) => test.name === 'terminal/checkmate')!.fen).isCheckmate()).toBe(true);
    expect(new Chess(BENCH_CASES.find((test) => test.name === 'terminal/stalemate')!.fen).isStalemate()).toBe(true);
    for (const name of ['terminal/checkmate', 'terminal/stalemate']) {
      const index = base.findIndex((row) => row.name === name);
      expect(base[index]).toMatchObject({ best: '-', score: null, depth: 0 });
      expect(mod[index]).toMatchObject({ best: '-', score: null, depth: 0 });
    }

    for (let i = 0; i < base.length; i++) {
      expect(base[i].name).toBe(mod[i].name);
      expect(base[i].nodes).toBeGreaterThanOrEqual(0);
      expect(mod[i].nodes).toBeGreaterThanOrEqual(0);
      expect(base[i].elapsedMs).toBeGreaterThanOrEqual(0);
      expect(mod[i].elapsedMs).toBeGreaterThanOrEqual(0);
      if (base[i].depth === mod[i].depth && base[i].score !== null && mod[i].score !== null) {
        expect(mod[i].score, `${mod[i].name} same-depth score`).toBe(base[i].score);
      }
    }

    const totals = (rows: BenchRow[]) => rows.reduce((s, r) => s + r.nodes, 0);
    console.log(`[bench] legacy total nodes: ${totals(base)}`);
    console.log(`[bench] modified total nodes: ${totals(mod)}`);
    for (let i = 0; i < base.length; i++) {
      const row = base[i];
      console.log(
        `[bench] legacy ${row.name}: nodes=${row.nodes} elapsed=${row.elapsedMs}ms nps=${row.nps} depth=${row.depth} best=${row.best} score=${row.score}`,
      );
      const modified = mod[i];
      console.log(
        `[bench] modified ${modified.name}: nodes=${modified.nodes} elapsed=${modified.elapsedMs}ms nps=${modified.nps} depth=${modified.depth} best=${modified.best} score=${modified.score}`,
      );
    }
  }, 120000);
});
