import { describe, expect, it } from 'vitest';
import { StockfishLiteAdapter } from './stockfishLiteAdapter';

class FakeStockfishWorker extends EventTarget {
  terminated = false;
  commands: string[] = [];
  holdSearch = false;
  mateScore = false;
  private activeMove = 'e2e4';
  private goStartedResolve: (() => void) | null = null;
  readonly goStarted = new Promise<void>((resolve) => { this.goStartedResolve = resolve; });

  postMessage(raw: unknown) {
    const command = String(raw);
    this.commands.push(command);
    if (command === 'uci') {
      queueMicrotask(() => this.emit('uciok'));
      return;
    }
    if (command === 'isready') {
      queueMicrotask(() => this.emit('readyok'));
      return;
    }
    if (command === 'stop') {
      queueMicrotask(() => this.emit(`bestmove ${this.activeMove}`));
      return;
    }
    if (command.startsWith('go ')) {
      this.goStartedResolve?.();
      const searchIndex = command.indexOf('searchmoves ');
      this.activeMove = searchIndex >= 0
        ? command.slice(searchIndex + 'searchmoves '.length).split(/\s+/)[0]
        : 'e2e4';
      if (this.holdSearch) return;
      queueMicrotask(() => {
        const score = this.mateScore ? 'mate 3' : 'cp 34';
        const reply = this.activeMove === 'd2d4' ? 'd7d5' : 'e7e5';
        this.emit(`info depth 8 seldepth 10 score ${score} nodes 100 time 20 pv ${this.activeMove} ${reply}`);
        this.emit(`bestmove ${this.activeMove}`);
      });
    }
  }

  terminate() {
    this.terminated = true;
  }

  private emit(line: string) {
    this.dispatchEvent(new MessageEvent('message', { data: line }));
  }
}

const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('StockfishLiteAdapter', () => {
  it('performs UCI handshake and returns a legal gameplay move', async () => {
    const worker = new FakeStockfishWorker();
    const adapter = new StockfishLiteAdapter(() => worker as unknown as Worker);
    const result = await adapter.play({
      requestId: 'play-1',
      gameId: 1,
      fen: startFen,
      level: 8,
      clock: { timed: false, whiteMs: null, blackMs: null },
      attempt: 0,
      thinkBudgetMs: 100,
    });
    expect(worker.commands.slice(0, 4)).toEqual([
      'uci',
      'setoption name Hash value 16',
      'setoption name MultiPV value 1',
      'isready',
    ]);
    expect(result.outcome).toBe('searched');
    expect(result.move).toEqual({ from: 'e2', to: 'e4' });
    expect(result.engine.id).toBe('stockfish-lite');
    adapter.dispose();
  });

  it('normalizes analysis scores, SAN, PV and constrained root searches', async () => {
    const worker = new FakeStockfishWorker();
    const adapter = new StockfishLiteAdapter(() => worker as unknown as Worker);
    const result = await adapter.analyze({
      requestId: 'analysis-1',
      gameId: 1,
      fen: startFen,
      maxTimeMs: 100,
      searchMoves: [{ from: 'd2', to: 'd4' }],
    });
    expect(worker.commands).toContain('go searchmoves d2d4 movetime 100');
    expect(result?.best).toEqual({ from: 'd2', to: 'd4' });
    expect(result?.lines[0]?.san).toBe('d4');
    expect(result?.lines[0]?.pv).toEqual([
      { from: 'd2', to: 'd4' },
      { from: 'd7', to: 'd5' },
    ]);
    expect(result?.lines[0]?.score).toBe(34);
    adapter.dispose();
  });

  it('maps mate scores into the Coach mate-score band', async () => {
    const worker = new FakeStockfishWorker();
    worker.mateScore = true;
    const adapter = new StockfishLiteAdapter(() => worker as unknown as Worker);
    const result = await adapter.analyze({
      requestId: 'analysis-mate',
      gameId: 1,
      fen: startFen,
      maxTimeMs: 100,
    });
    expect(result?.lines[0]?.score).toBe(99_970);
    adapter.dispose();
  });

  it('stops a cancelled search and ignores its bestmove as a result', async () => {
    const worker = new FakeStockfishWorker();
    worker.holdSearch = true;
    const adapter = new StockfishLiteAdapter(() => worker as unknown as Worker);
    const controller = new AbortController();
    const pending = adapter.analyze({
      requestId: 'analysis-cancel',
      gameId: 1,
      fen: startFen,
      maxTimeMs: 500,
      signal: controller.signal,
    });
    await worker.goStarted;
    controller.abort();
    await expect(pending).resolves.toBeNull();
    expect(worker.commands).toContain('stop');
    adapter.dispose();
  });

  it('rejects a supplied history that does not reconstruct the requested FEN', async () => {
    const worker = new FakeStockfishWorker();
    const adapter = new StockfishLiteAdapter(() => worker as unknown as Worker);
    await expect(adapter.analyze({
      requestId: 'analysis-history-mismatch',
      gameId: 1,
      fen: startFen,
      maxTimeMs: 100,
      history: {
        baseFen: startFen,
        moves: [{ from: 'e2', to: 'e4' }],
      },
    })).rejects.toThrow('mismatched or invalid position history');
    expect(worker.commands).toHaveLength(0);
    adapter.dispose();
  });

  it('returns terminal without starting a search when there are no legal moves', async () => {
    const worker = new FakeStockfishWorker();
    const adapter = new StockfishLiteAdapter(() => worker as unknown as Worker);
    const result = await adapter.play({
      requestId: 'terminal-1',
      gameId: 1,
      fen: '7k/6Q1/6K1/8/8/8/8/8 b - - 0 1',
      level: 8,
      clock: { timed: false, whiteMs: null, blackMs: null },
      attempt: 0,
      thinkBudgetMs: 100,
    });
    expect(result.outcome).toBe('terminal');
    expect(worker.commands).toHaveLength(0);
    adapter.dispose();
  });
});
