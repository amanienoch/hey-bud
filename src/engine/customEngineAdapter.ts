import type { PositionInput, UciMove } from '../game/core';
import {
  isAnalyzeWorkerResponse,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type PlayRequest,
} from './protocol';
import { PlayWorkerClient, WorkerRequestError } from './workerClient';
import type {
  ChessEngine,
  EngineAnalysisRequest,
  EngineAnalysisResult,
  EnginePlayRequest,
  EnginePlayResult,
} from './types';

export type CustomEngineAdapterOptions = {
  createPlayWorker: () => Worker;
  createAnalysisWorker: () => Worker;
  version?: string;
};

export class CustomEngineAdapter implements ChessEngine {
  readonly identity = {
    id: 'custom' as const,
    name: 'Hey Bud Custom Engine',
    version: 'hey-bud-custom',
  };

  private readonly playClient: PlayWorkerClient;
  private analysisWorker: Worker | null = null;
  private readonly pendingAnalysis = new Map<string, AbortController>();
  private readonly pendingPlay = new Map<string, AbortController>();
  private readonly createAnalysisWorker: () => Worker;

  constructor(options: CustomEngineAdapterOptions) {
    this.playClient = new PlayWorkerClient(options.createPlayWorker);
    this.createAnalysisWorker = options.createAnalysisWorker;
    this.identity.version = options.version ?? 'hey-bud-custom';
  }

  async play(request: EnginePlayRequest): Promise<EnginePlayResult> {
    const workerRequest: PlayRequest = {
      mode: 'play',
      requestId: request.requestId,
      gameId: request.gameId,
      fen: request.fen,
      level: request.level,
      history: request.history,
      clock: request.clock,
      attempt: request.attempt,
      thinkBudgetMs: request.thinkBudgetMs,
    };
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (request.signal?.aborted) controller.abort();
    request.signal?.addEventListener('abort', abort, { once: true });
    this.pendingPlay.set(request.requestId, controller);
    let response: Awaited<ReturnType<PlayWorkerClient['request']>>;
    try {
      response = await this.playClient.request(
        workerRequest,
        request.thinkBudgetMs + 500,
        controller.signal,
      );
    } finally {
      this.pendingPlay.delete(request.requestId);
      request.signal?.removeEventListener('abort', abort);
    }
    if (response.type === 'terminal') {
      return {
        engine: this.identity,
        outcome: 'terminal',
        move: null,
        depthReached: 0,
        nodes: 0,
        elapsedMs: 0,
      };
    }
    if (response.type === 'error') {
      throw new WorkerRequestError(response.message, response.recoverable);
    }
    return {
      engine: this.identity,
      outcome: response.outcome,
      move: {
        from: response.from as UciMove['from'],
        to: response.to as UciMove['to'],
        ...(response.promotion ? { promotion: response.promotion as 'q' | 'r' | 'b' | 'n' } : {}),
      },
      depthReached: response.depthReached,
      nodes: response.stats.nodes,
      elapsedMs: response.stats.elapsedMs,
    };
  }

  async analyze(request: EngineAnalysisRequest): Promise<EngineAnalysisResult | null> {
    if (request.signal?.aborted) return null;
    const worker = this.getAnalysisWorker();
    if (!worker) return null;
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal?.addEventListener('abort', abort, { once: true });
    this.pendingAnalysis.set(request.requestId, controller);
    const workerRequest: AnalyzeRequest = {
      mode: 'analyze',
      requestId: request.requestId,
      gameId: request.gameId,
      fen: request.fen,
      maxTimeMs: request.maxTimeMs,
      ...(request.history ? { history: request.history as PositionInput } : {}),
    };
    try {
      const response = await this.requestAnalysis(worker, workerRequest, controller.signal);
      if (!response || response.type === 'error') return null;
      return this.normalizeAnalysis(response);
    } finally {
      this.pendingAnalysis.delete(request.requestId);
      request.signal?.removeEventListener('abort', abort);
    }
  }

  cancel(requestId: string): void {
    this.pendingPlay.get(requestId)?.abort();
    this.pendingAnalysis.get(requestId)?.abort();
  }

  dispose(): void {
    for (const controller of this.pendingPlay.values()) controller.abort();
    this.pendingPlay.clear();
    this.playClient.dispose();
    for (const controller of this.pendingAnalysis.values()) controller.abort();
    this.pendingAnalysis.clear();
    this.analysisWorker?.terminate();
    this.analysisWorker = null;
  }

  private getAnalysisWorker(): Worker | null {
    try {
      if (!this.analysisWorker) this.analysisWorker = this.createAnalysisWorker();
      return this.analysisWorker;
    } catch {
      return null;
    }
  }

  private requestAnalysis(
    worker: Worker,
    request: AnalyzeRequest,
    signal: AbortSignal,
  ): Promise<AnalyzeResponse | null> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (response: AnalyzeResponse | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        worker.removeEventListener('messageerror', onMessageError);
        signal.removeEventListener('abort', onAbort);
        resolve(response);
      };
      const onMessage: EventListener = (event) => {
        const data = (event as MessageEvent<unknown>).data;
        if (!data || typeof data !== 'object' ||
          (data as Partial<AnalyzeRequest>).requestId !== request.requestId ||
          (data as Partial<AnalyzeRequest>).gameId !== request.gameId ||
          (data as Partial<AnalyzeRequest>).fen !== request.fen) return;
        if (!isAnalyzeWorkerResponse(data, request) || data.type === 'error') {
          finish(null);
          return;
        }
        finish(data);
      };
      const onError: EventListener = () => finish(null);
      const onMessageError: EventListener = () => finish(null);
      const onAbort = () => finish(null);
      const timer = setTimeout(() => finish(null), Math.max(15000, (request.maxTimeMs ?? 1500) * 10));
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onMessageError);
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        worker.postMessage(request);
      } catch {
        finish(null);
      }
    });
  }

  private normalizeAnalysis(response: AnalyzeResponse): EngineAnalysisResult {
    return {
      engine: this.identity,
      best: response.best ? {
        from: response.best.from as UciMove['from'],
        to: response.best.to as UciMove['to'],
      } : null,
      lines: response.moves.map((move) => ({
        move: {
          from: move.from as EngineAnalysisResult['lines'][number]['move']['from'],
          to: move.to as EngineAnalysisResult['lines'][number]['move']['to'],
          ...(move.promotion ? { promotion: move.promotion as 'q' | 'r' | 'b' | 'n' } : {}),
        },
        san: move.san,
        score: move.score,
        depth: response.stats.depthReached,
        pv: [],
      })),
      depthReached: response.stats.depthReached,
      nodes: response.stats.nodes,
      elapsedMs: response.stats.elapsedMs,
    };
  }
}

export function createCustomEngineAdapter(): CustomEngineAdapter {
  return new CustomEngineAdapter({
    createPlayWorker: () => new Worker(new URL('./chessEngine.worker.ts', import.meta.url), { type: 'module' }),
    createAnalysisWorker: () => new Worker(new URL('./chessEngine.worker.ts', import.meta.url), { type: 'module' }),
  });
}
