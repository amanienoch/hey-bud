import { describe, expect, it } from 'vitest';
import { CustomEngineAdapter } from './customEngineAdapter';

class FakeWorker extends EventTarget {
  terminated = false;

  postMessage(raw: unknown) {
    const request = raw as Record<string, unknown>;
    const response = request.mode === 'play'
      ? {
          requestId: request.requestId,
          gameId: request.gameId,
          fen: request.fen,
          type: 'move',
          mode: 'play',
          engine: 'custom',
          outcome: 'searched',
          from: 'e2',
          to: 'e4',
          stats: { nodes: 12, elapsedMs: 4, nps: 3000, depthReached: 1 },
          depthReached: 1,
          iterationCompleted: true,
          attempt: request.attempt,
        }
      : {
          requestId: request.requestId,
          gameId: request.gameId,
          fen: request.fen,
          type: 'analysis',
          mode: 'analyze',
          engine: 'custom',
          best: { from: 'e2', to: 'e4' },
          moves: [{ from: 'e2', to: 'e4', san: 'e4', score: 24 }],
          stats: { nodes: 20, elapsedMs: 5, nps: 4000, depthReached: 2 },
        };
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: response })));
  }

  terminate() {
    this.terminated = true;
  }
}

describe('CustomEngineAdapter', () => {
  it('normalizes gameplay worker responses', async () => {
    const playWorker = new FakeWorker();
    const adapter = new CustomEngineAdapter({
      createPlayWorker: () => playWorker as unknown as Worker,
      createAnalysisWorker: () => new FakeWorker() as unknown as Worker,
    });
    const result = await adapter.play({
      requestId: 'play-1',
      gameId: 1,
      fen: 'start-position',
      level: 1,
      clock: { timed: false, whiteMs: null, blackMs: null },
      attempt: 0,
      thinkBudgetMs: 100,
    });
    expect(result.engine.id).toBe('custom');
    expect(result.move).toEqual({ from: 'e2', to: 'e4' });
    expect(result.outcome).toBe('searched');
  });

  it('normalizes analysis responses and disposes owned workers', async () => {
    const playWorker = new FakeWorker();
    const analysisWorker = new FakeWorker();
    const adapter = new CustomEngineAdapter({
      createPlayWorker: () => playWorker as unknown as Worker,
      createAnalysisWorker: () => analysisWorker as unknown as Worker,
    });
    await adapter.play({
      requestId: 'play-2',
      gameId: 1,
      fen: 'start-position',
      level: 1,
      clock: { timed: false, whiteMs: null, blackMs: null },
      attempt: 0,
      thinkBudgetMs: 100,
    });
    const result = await adapter.analyze({
      requestId: 'analysis-1',
      gameId: 1,
      fen: 'start-position',
      maxTimeMs: 100,
    });
    expect(result?.best).toEqual({ from: 'e2', to: 'e4' });
    expect(result?.lines.at(0)?.score).toBe(24);
    adapter.dispose();
    expect(playWorker.terminated).toBe(true);
    expect(analysisWorker.terminated).toBe(true);
  });
});
