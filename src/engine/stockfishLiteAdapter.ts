import { Chess } from 'chess.js';
import { replayPosition, type UciMove } from '../game/core';
import type {
  ChessEngine,
  EngineAnalysisLine,
  EngineAnalysisRequest,
  EngineAnalysisResult,
  EngineIdentity,
  EnginePlayRequest,
  EnginePlayResult,
} from './types';
import { WorkerRequestError } from './workerClient';

const ENGINE_IDENTITY: EngineIdentity = {
  id: 'stockfish-lite',
  name: 'Stockfish 19 Lite',
  version: 'stockfish.js-19.0.2-lite-single',
};
const ENGINE_SCRIPT = 'engines/stockfish-19-lite-single.js';
const HANDSHAKE_TIMEOUT_MS = 15_000;
const STOP_GRACE_MS = 1_500;
const MATE_SCORE = 100_000;
const MATE_PLY_FACTOR = 10;

type ParsedInfo = {
  multipv: number;
  depth: number;
  nodes: number;
  timeMs: number;
  score: number;
  pv: string[];
};

type Waiter = {
  predicate: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type ActiveSearch = {
  requestId: string;
  fen: string;
  startedAt: number;
  info: Map<number, ParsedInfo>;
  resolve: (result: EngineAnalysisResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  stopTimer?: ReturnType<typeof setTimeout>;
  cancelled: boolean;
  abort?: () => void;
  signal?: AbortSignal;
};

function uciMove(move: UciMove): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function parseUciMove(value: string): UciMove | null {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(value);
  if (!match) return null;
  return {
    from: match[1] as UciMove['from'],
    to: match[2] as UciMove['to'],
    ...(match[3] ? { promotion: match[3] as UciMove['promotion'] } : {}),
  };
}

function scoreFromUci(kind: 'cp' | 'mate', value: number): number {
  if (kind === 'cp') return value;
  const sign = value < 0 ? -1 : 1;
  return sign * (MATE_SCORE - Math.min(Math.abs(value), 1_000) * MATE_PLY_FACTOR);
}

function parseInfo(line: string): ParsedInfo | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== 'info' || tokens.includes('lowerbound') || tokens.includes('upperbound')) return null;
  const valueAfter = (key: string): string | undefined => {
    const index = tokens.indexOf(key);
    return index >= 0 ? tokens[index + 1] : undefined;
  };
  const depth = Number(valueAfter('depth'));
  const nodes = Number(valueAfter('nodes') ?? 0);
  const timeMs = Number(valueAfter('time') ?? 0);
  const multiPv = Number(valueAfter('multipv') ?? 1);
  const scoreIndex = tokens.indexOf('score');
  const scoreKind = scoreIndex >= 0 ? tokens[scoreIndex + 1] : undefined;
  const scoreValue = scoreIndex >= 0 ? Number(tokens[scoreIndex + 2]) : NaN;
  const pvIndex = tokens.indexOf('pv');
  if (
    !Number.isSafeInteger(depth) || depth < 0 ||
    !Number.isFinite(nodes) || nodes < 0 ||
    !Number.isFinite(timeMs) || timeMs < 0 ||
    !Number.isSafeInteger(multiPv) || multiPv < 1 ||
    (scoreKind !== 'cp' && scoreKind !== 'mate') ||
    !Number.isFinite(scoreValue) ||
    pvIndex < 0 || pvIndex === tokens.length - 1
  ) return null;
  const pv = tokens.slice(pvIndex + 1);
  if (!pv.every((move) => parseUciMove(move) !== null)) return null;
  return {
    multipv: multiPv,
    depth,
    nodes,
    timeMs,
    score: scoreFromUci(scoreKind, scoreValue),
    pv,
  };
}

function parsePv(fen: string, pv: string[]): { moves: UciMove[]; san: string } | null {
  const game = new Chess(fen);
  const moves: UciMove[] = [];
  let san = '';
  for (const token of pv) {
    const move = parseUciMove(token);
    if (!move) break;
    try {
      const played = game.move(move);
      if (moves.length === 0) san = played.san;
      moves.push(move);
    } catch {
      break;
    }
  }
  if (moves.length === 0 || !san) return null;
  return { moves, san };
}

function positionCommand(fen: string, history?: EngineAnalysisRequest['history']): string {
  if (!history) {
    try {
      new Chess(fen);
    } catch {
      throw new WorkerRequestError('Stockfish received an invalid FEN position.', false);
    }
    return `position fen ${fen}`;
  }
  const replayed = replayPosition(history);
  if (!replayed || replayed.fen() !== fen) {
    throw new WorkerRequestError('Stockfish rejected mismatched or invalid position history.', false);
  }
  const moves = history.moves.map(uciMove);
  return `position fen ${history.baseFen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`;
}

/**
 * Stockfish's browser worker speaks UCI through string postMessages. This
 * adapter is the only layer that knows that protocol; application features
 * receive ordinary ChessEngine requests/results.
 */
export class StockfishLiteAdapter implements ChessEngine {
  readonly identity = ENGINE_IDENTITY;
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private waiters = new Set<Waiter>();
  private active: ActiveSearch | null = null;
  private queue: Promise<void> = Promise.resolve();
  private lastGameId: number | null = null;
  private disposed = false;

  constructor(private readonly createWorker: () => Worker = createStockfishLiteWorker) {}

  play(request: EnginePlayRequest): Promise<EnginePlayResult> {
    return this.enqueue(async () => {
      let board: Chess;
      try {
        board = new Chess(request.fen);
      } catch {
        throw new WorkerRequestError('Stockfish received an invalid FEN position.', false);
      }
      const legal = board.moves({ verbose: true });
      if (legal.length === 0) {
        return {
          engine: this.identity,
          outcome: 'terminal',
          move: null,
          depthReached: 0,
          nodes: 0,
          elapsedMs: 0,
        };
      }
      const result = await this.search({
        requestId: request.requestId,
        gameId: request.gameId,
        fen: request.fen,
        history: request.history,
        maxTimeMs: request.thinkBudgetMs,
        signal: request.signal,
      });
      const move = result.best;
      if (!move) throw new WorkerRequestError('Stockfish returned no legal best move.');
      try {
        board.move(move);
      } catch {
        throw new WorkerRequestError('Stockfish returned an illegal move.');
      }
      return {
        engine: this.identity,
        outcome: 'searched',
        move,
        depthReached: result.depthReached,
        nodes: result.nodes,
        elapsedMs: result.elapsedMs,
      };
    });
  }

  analyze(request: EngineAnalysisRequest): Promise<EngineAnalysisResult | null> {
    return this.enqueue(async () => {
      if (request.signal?.aborted) return null;
      try {
        return await this.search({
          requestId: request.requestId,
          gameId: request.gameId,
          fen: request.fen,
          history: request.history,
          maxTimeMs: request.maxTimeMs,
          searchMoves: request.searchMoves,
          signal: request.signal,
        });
      } catch (error) {
        if (request.signal?.aborted) return null;
        throw error;
      }
    });
  }

  cancel(requestId: string): void {
    if (this.active?.requestId !== requestId) return;
    this.stopActiveSearch();
  }

  dispose(): void {
    this.disposed = true;
    const error = new WorkerRequestError('Stockfish worker was disposed.', false);
    this.active?.reject(error);
    this.clearActive();
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.waiters.clear();
    this.worker?.removeEventListener('message', this.onMessage);
    this.worker?.removeEventListener('error', this.onError);
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.lastGameId = null;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = async () => {
      if (this.disposed) throw new WorkerRequestError('Stockfish adapter is disposed.', false);
      return operation();
    };
    const result = this.queue.then(run, run);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private getWorker(): Worker {
    if (!this.worker) {
      const worker = this.createWorker();
      worker.addEventListener('message', this.onMessage);
      worker.addEventListener('error', this.onError);
      worker.addEventListener('messageerror', this.onError);
      this.worker = worker;
    }
    return this.worker;
  }

  private async ensureReady(): Promise<void> {
    if (this.disposed) throw new WorkerRequestError('Stockfish adapter is disposed.', false);
    if (this.readyPromise) return this.readyPromise;
    const worker = this.getWorker();
    this.readyPromise = (async () => {
      const uciOk = this.waitForLine((line) => line === 'uciok', HANDSHAKE_TIMEOUT_MS);
      worker.postMessage('uci');
      await uciOk;
      worker.postMessage('setoption name Hash value 16');
      worker.postMessage('setoption name MultiPV value 1');
      const readyOk = this.waitForLine((line) => line === 'readyok', HANDSHAKE_TIMEOUT_MS);
      worker.postMessage('isready');
      await readyOk;
    })().catch((error) => {
      this.resetWorker(error instanceof Error ? error : new Error('Stockfish initialization failed.'));
      throw error;
    });
    return this.readyPromise;
  }

  private waitForLine(predicate: (line: string) => boolean, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve: (line) => {
          clearTimeout(waiter.timer);
          this.waiters.delete(waiter);
          resolve(line);
        },
        reject: (error) => {
          clearTimeout(waiter.timer);
          this.waiters.delete(waiter);
          reject(error);
        },
        timer: setTimeout(() => {
          waiter.reject(new WorkerRequestError('Stockfish UCI handshake timed out.'));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  private async search(input: {
    requestId: string;
    gameId: number;
    fen: string;
    history?: EngineAnalysisRequest['history'];
    maxTimeMs: number;
    searchMoves?: UciMove[];
    signal?: AbortSignal;
  }): Promise<EngineAnalysisResult> {
    if (input.signal?.aborted) throw new WorkerRequestError('Stockfish search was cancelled.', false);
    const position = positionCommand(input.fen, input.history);
    await this.ensureReady();
    if (input.signal?.aborted) throw new WorkerRequestError('Stockfish search was cancelled.', false);
    const worker = this.getWorker();

    if (this.lastGameId !== input.gameId) {
      worker.postMessage('ucinewgame');
      const readyOk = this.waitForLine((line) => line === 'readyok', HANDSHAKE_TIMEOUT_MS);
      worker.postMessage('isready');
      await readyOk;
      this.lastGameId = input.gameId;
    }
    if (input.signal?.aborted) throw new WorkerRequestError('Stockfish search was cancelled.', false);

    return new Promise((resolve, reject) => {
      const startedAt = performance.now();
      const active: ActiveSearch = {
        requestId: input.requestId,
        fen: input.fen,
        startedAt,
        info: new Map(),
        resolve,
        reject,
        timer: setTimeout(() => {
          this.resetWorker(new WorkerRequestError('Stockfish search timed out.'));
        }, Math.max(10_000, input.maxTimeMs + 5_000)),
        cancelled: false,
        signal: input.signal,
      };
      const abort = () => this.stopActiveSearch();
      active.abort = abort;
      this.active = active;
      input.signal?.addEventListener('abort', abort, { once: true });
      const searchMoves = input.searchMoves?.length
        ? `searchmoves ${input.searchMoves.map(uciMove).join(' ')} `
        : '';
      try {
        worker.postMessage(position);
        worker.postMessage(`go ${searchMoves}movetime ${Math.max(1, Math.floor(input.maxTimeMs))}`);
      } catch (error) {
        this.resetWorker(error instanceof Error ? error : new WorkerRequestError('Stockfish command failed.'));
      }
    });
  }

  private stopActiveSearch(): void {
    const active = this.active;
    if (!active || active.cancelled) return;
    active.cancelled = true;
    try {
      this.worker?.postMessage('stop');
    } catch {
      this.resetWorker(new WorkerRequestError('Stockfish could not be stopped.', false));
      return;
    }
    active.stopTimer = setTimeout(() => {
      this.resetWorker(new WorkerRequestError('Stockfish did not acknowledge stop.', false));
    }, STOP_GRACE_MS);
  }

  private onMessage = (event: Event): void => {
    const data = (event as MessageEvent<unknown>).data;
    if (typeof data !== 'string') return;
    const line = data.trim();
    for (const waiter of [...this.waiters]) {
      if (waiter.predicate(line)) waiter.resolve(line);
    }
    if (line.startsWith('info ')) {
      const parsed = parseInfo(line);
      if (parsed && this.active) this.active.info.set(parsed.multipv, parsed);
      return;
    }
    if (line.startsWith('bestmove ')) {
      const active = this.active;
      if (!active) return;
      if (active.cancelled) {
        active.reject(new WorkerRequestError('Stockfish search was cancelled.', false));
        this.clearActive();
        return;
      }
      const token = line.split(/\s+/)[1];
      const best = token ? parseUciMove(token) : null;
      const infos = [...active.info.values()].sort((a, b) => a.multipv - b.multipv);
      const lines: EngineAnalysisLine[] = infos.flatMap((info) => {
        const pv = parsePv(active.fen, info.pv);
        if (!pv) return [];
        return [{
          move: pv.moves[0],
          san: pv.san,
          score: info.score,
          depth: info.depth,
          pv: pv.moves,
        }];
      });
      const stats = infos[0];
      const result: EngineAnalysisResult = {
        engine: this.identity,
        best,
        lines,
        depthReached: stats?.depth ?? 0,
        nodes: stats?.nodes ?? 0,
        elapsedMs: stats?.timeMs ?? Math.max(0, Math.round(performance.now() - active.startedAt)),
      };
      active.resolve(result);
      this.clearActive();
    }
  };

  private onError = (event: Event): void => {
    const message = event instanceof ErrorEvent && event.message
      ? event.message
      : 'Stockfish worker crashed.';
    this.resetWorker(new WorkerRequestError(message));
  };

  private clearActive(): void {
    if (!this.active) return;
    clearTimeout(this.active.timer);
    if (this.active.stopTimer) clearTimeout(this.active.stopTimer);
    this.active.signal?.removeEventListener('abort', this.active.abort!);
    this.active.abort = undefined;
    this.active = null;
  }

  private resetWorker(error: Error): void {
    this.active?.reject(error);
    this.clearActive();
    for (const waiter of [...this.waiters]) waiter.reject(error);
    this.waiters.clear();
    this.worker?.removeEventListener('message', this.onMessage);
    this.worker?.removeEventListener('error', this.onError);
    this.worker?.removeEventListener('messageerror', this.onError);
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.lastGameId = null;
  }
}

export function createStockfishLiteWorker(): Worker {
  const url = new URL(`${import.meta.env.BASE_URL}${ENGINE_SCRIPT}`, globalThis.location.href);
  return new Worker(url);
}
