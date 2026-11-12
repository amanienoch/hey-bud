import { describe, expect, it } from 'vitest';
import { formatStrengthBenchmark, type StrengthBenchmarkReport } from './strengthBenchmark';

describe('strength benchmark reporting', () => {
  it('formats stable summary metrics and row details', () => {
    const report: StrengthBenchmarkReport = {
      suiteVersion: 'strength-v1',
      engine: 'hey-bud-custom',
      config: { useTT: true, ordering: 'mvv-lva' },
      fixedDepth: 2,
      budgetMs: 120,
      rows: [
        {
          name: 'mate/example',
          category: 'mate',
          bestMove: 'f3f7',
          expectedMoves: ['f3f7'],
          solved: true,
          fixedDepthBest: 'f3f7',
          fixedDepthNodes: 10,
          score: 99000,
          nodes: 20,
          elapsedMs: 5,
          nps: 4000,
          depthReached: 2,
        },
      ],
      solved: 1,
      scoredCases: 1,
      averageNodes: 20,
      averageNps: 4000,
      averageDepth: 2,
    };
    const output = formatStrengthBenchmark(report);
    expect(output).toContain('solved=1/1');
    expect(output).toContain('solved mate/example');
    expect(output).toContain('fixedNodes=10');
  });
});
