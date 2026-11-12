import { Chess } from 'chess.js';
import { analyzePosition, MODIFIED_CONFIG, searchFixedDepth, type SearchConfig } from './search';

export type StrengthCategory = 'mate' | 'tactics' | 'opening' | 'middlegame' | 'endgame' | 'terminal';

export type StrengthBenchmarkCase = {
  name: string;
  category: StrengthCategory;
  fen: string;
  expectedMoves?: string[];
};

export type StrengthBenchmarkRow = {
  name: string;
  category: StrengthCategory;
  bestMove: string;
  expectedMoves: string[];
  solved: boolean | null;
  fixedDepthBest: string;
  fixedDepthNodes: number;
  score: number | null;
  nodes: number;
  elapsedMs: number;
  nps: number;
  depthReached: number;
};

export type StrengthBenchmarkReport = {
  suiteVersion: string;
  engine: string;
  config: SearchConfig;
  fixedDepth: number;
  budgetMs: number;
  rows: StrengthBenchmarkRow[];
  solved: number;
  scoredCases: number;
  averageNodes: number;
  averageNps: number;
  averageDepth: number;
};

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Small deterministic suite for comparing engine changes over time. */
export const STRENGTH_BENCHMARK_CASES: StrengthBenchmarkCase[] = [
  {
    name: 'mate/scholars-mate',
    category: 'mate',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1',
    expectedMoves: ['f3f7'],
  },
  {
    name: 'tactics/knight-fork',
    category: 'tactics',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1',
  },
  {
    name: 'opening/start-position',
    category: 'opening',
    fen: START_FEN,
  },
  {
    name: 'opening/italian-defense',
    category: 'opening',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 3 3',
  },
  {
    name: 'middlegame/sicilian',
    category: 'middlegame',
    fen: 'r1bqkb1r/pp1ppppp/2n2n2/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 4 4',
  },
  {
    name: 'endgame/king-and-pawn',
    category: 'endgame',
    fen: '8/8/4k3/8/3K4/8/3P4/8 w - - 0 1',
  },
  {
    name: 'endgame/promotion-race',
    category: 'endgame',
    fen: '8/P7/8/8/8/8/7k/7K w - - 0 1',
  },
  {
    name: 'terminal/checkmate',
    category: 'terminal',
    fen: '7k/6Q1/5K2/8/8/8/8/8 b - - 0 1',
    expectedMoves: [],
  },
  {
    name: 'terminal/stalemate',
    category: 'terminal',
    fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',
    expectedMoves: [],
  },
];

function moveId(move: { from: string; to: string; promotion?: string }): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function runStrengthBenchmark(
  cases: readonly StrengthBenchmarkCase[] = STRENGTH_BENCHMARK_CASES,
  config: SearchConfig = MODIFIED_CONFIG,
  fixedDepth = 2,
  budgetMs = 120,
): StrengthBenchmarkReport {
  const rows = cases.map((testCase) => {
    const game = new Chess(testCase.fen);
    const fixed = searchFixedDepth(testCase.fen, fixedDepth, config);
    const analyzed = analyzePosition(testCase.fen, budgetMs, config);
    const top = analyzed.moves[0];
    const bestMove = top ? moveId(top) : '-';
    const fixedDepthBest = fixed.best ? moveId(fixed.best) : '-';
    const expectedMoves = testCase.expectedMoves ?? [];
    const solved = testCase.expectedMoves
      ? expectedMoves.length === 0
        ? game.isGameOver()
        : expectedMoves.includes(bestMove)
      : null;
    return {
      name: testCase.name,
      category: testCase.category,
      bestMove,
      expectedMoves,
      solved,
      fixedDepthBest,
      fixedDepthNodes: fixed.nodes,
      score: top?.score ?? null,
      nodes: analyzed.stats.nodes,
      elapsedMs: analyzed.stats.elapsedMs,
      nps: analyzed.stats.nps,
      depthReached: analyzed.stats.depthReached,
    } satisfies StrengthBenchmarkRow;
  });

  const scoredRows = rows.filter((row) => row.solved !== null);
  return {
    suiteVersion: 'strength-v1',
    engine: 'hey-bud-custom',
    config,
    fixedDepth,
    budgetMs,
    rows,
    solved: scoredRows.filter((row) => row.solved).length,
    scoredCases: scoredRows.length,
    averageNodes: Math.round(average(rows.map((row) => row.nodes))),
    averageNps: Math.round(average(rows.map((row) => row.nps))),
    averageDepth: Math.round(average(rows.map((row) => row.depthReached)) * 100) / 100,
  };
}

export function formatStrengthBenchmark(report: StrengthBenchmarkReport): string {
  const lines = [
    `suite=${report.suiteVersion} engine=${report.engine} depth=${report.fixedDepth} budget=${report.budgetMs}ms`,
    `solved=${report.solved}/${report.scoredCases} avgNodes=${report.averageNodes} avgNps=${report.averageNps} avgDepth=${report.averageDepth}`,
  ];
  for (const row of report.rows) {
    const result = row.solved === null ? 'unscored' : row.solved ? 'solved' : 'missed';
    lines.push(
      `${result} ${row.name} best=${row.bestMove} fixed=${row.fixedDepthBest} ` +
        `nodes=${row.nodes} nps=${row.nps} depth=${row.depthReached} score=${row.score ?? '-'} ` +
        `fixedNodes=${row.fixedDepthNodes}`,
    );
  }
  return lines.join('\n');
}
