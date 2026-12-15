import { Chess } from 'chess.js';
import { gradeFor, accuracyFromMoves, gradeCounts, type Grade } from './grades';
import { commentFor } from './commentary';
import { detectOpening } from './openings';
import type { PositionInput, UciMove } from '../game/core';
import type { ChessEngine, EngineAnalysisResult, EngineId } from '../engine/types';
import {
  isAnalyzeWorkerResponse,
  nextRequestId,
  type AnalyzeRequest,
  type AnalyzeResponse as WorkerAnalyzeResponse,
} from '../engine/protocol';

export type PlyAnalysis = {
  grade: Grade;
  cpl: number;
  bestCp: number;
  playedCp: number;
  playedSan: string;
  bestSan: string;
  bestFrom: string;
  bestTo: string;
  comment: string;
  isMoverWhite: boolean;
  /** The position before the move, used to connect Coach feedback to review. */
  fenBefore?: string;
  playedFrom?: string;
  playedTo?: string;
  playedPromotion?: string;
  scoreAvailable?: boolean;
};

export type GameReport = {
  plies: PlyAnalysis[];
  accuracy: { w: number; b: number };
  counts: { w: Record<Grade, number>; b: Record<Grade, number> };
  opening: string | null;
  analysisStatus?: 'complete';
  analysisSchemaVersion?: number;
  engine?: EngineId;
  engineVersion?: string;
  gameFingerprint?: string;
  createdAt?: number;
};

export type AnalyzeResponse = WorkerAnalyzeResponse;

const PIECE_MATERIAL: Record<string, number> = { p: 100, n: 300, b: 300, r: 500, q: 900 };

// Time budget per analyzed position (ms). Exact root scores (full-window
// search per move) need depth 2 to be reachable — measured at ~1.2-1.5s on
// chess.js — so the historical 400ms budget (which only completed depth 1)
// was raised to the smallest value that reliably completes depth 2.
const ANALYZE_PLY_MS = 1500;

function toWorkerAnalysis(result: EngineAnalysisResult, request: AnalyzeRequest): AnalyzeResponse {
  return {
    requestId: request.requestId,
    gameId: request.gameId,
    fen: request.fen,
    type: 'analysis',
    mode: 'analyze',
    engine: result.engine.id,
    best: result.best ? { from: result.best.from, to: result.best.to } : null,
    moves: result.lines.map((line) => ({
      ...line.move,
      san: line.san,
      score: line.score,
    })),
    stats: {
      nodes: result.nodes,
      elapsedMs: result.elapsedMs,
      nps: result.elapsedMs > 0 ? Math.round(result.nodes * 1000 / result.elapsedMs) : 0,
      depthReached: result.depthReached,
    },
  };
}

export async function analyzePositionWithEngine(
  engine: ChessEngine,
  fen: string,
  maxTimeMs: number,
  history?: PositionInput,
  signal?: AbortSignal,
  searchMoves?: UciMove[],
): Promise<AnalyzeResponse | null> {
  const request: AnalyzeRequest = {
    mode: 'analyze',
    requestId: nextRequestId(),
    gameId: 0,
    fen,
    maxTimeMs,
    ...(history ? { history } : {}),
  };
  const result = await engine.analyze({
    requestId: request.requestId,
    gameId: request.gameId,
    fen,
    maxTimeMs,
    ...(history ? { history } : {}),
    ...(signal ? { signal } : {}),
    ...(searchMoves ? { searchMoves } : {}),
  });
  return result ? toWorkerAnalysis(result, request) : null;
}

let worker: Worker | null = null;

export function getWorker(): Worker | null {
  try {
    if (!worker) {
      worker = new Worker(new URL('../engine/chessEngine.worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return worker;
  } catch {
    return null;
  }
}

export function requestAnalysis(
  engine: Worker,
  fen: string,
  maxTimeMs: number,
  history?: PositionInput,
): Promise<AnalyzeResponse | null> {
  return new Promise((resolve) => {
    const request: AnalyzeRequest = {
      mode: 'analyze',
      requestId: nextRequestId(),
      gameId: 0,
      fen,
      maxTimeMs,
      ...(history ? { history } : {}),
    };
    let settled = false;
    const finish = (response: AnalyzeResponse | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      engine.removeEventListener('message', onMessage);
      engine.removeEventListener('error', onError);
      engine.removeEventListener('messageerror', onMessageError);
      resolve(response);
    };
    const onMessage: EventListener = (event) => {
      const data = (event as MessageEvent<unknown>).data;
      if (
        !data ||
        typeof data !== 'object' ||
        (data as Partial<AnalyzeRequest>).requestId !== request.requestId ||
        (data as Partial<AnalyzeRequest>).gameId !== request.gameId ||
        (data as Partial<AnalyzeRequest>).fen !== request.fen
      ) {
        return;
      }
      if (!isAnalyzeWorkerResponse(data, request) || data.type === 'error') {
        finish(null);
        return;
      }
      finish(data);
    };
    const onError: EventListener = () => finish(null);
    const onMessageError: EventListener = () => finish(null);
    const timer = setTimeout(
      () => finish(null),
      Math.max(15000, maxTimeMs * 10),
    );

    engine.addEventListener('message', onMessage);
    engine.addEventListener('error', onError);
    engine.addEventListener('messageerror', onMessageError);
    try {
      engine.postMessage(request);
    } catch {
      finish(null);
    }
  });
}

/**
 * Analyzes every position of a game, one ply at a time, through the engine
 * worker. `fens[i]` is the position *before* ply i. Cancellation via flag.
 */
export async function analyzeGame(
  fens: string[],
  sanHistory: string[],
  onProgress: (done: number, total: number) => void,
  cancelled: { value: boolean; controller?: AbortController },
  // Optional per-position engine budget override (test seam); production
  // analysis always uses the default.
  maxTimeMs: number = ANALYZE_PLY_MS,
  positionHistory?: PositionInput,
  engineAdapter?: ChessEngine,
): Promise<GameReport | null> {
  const worker = engineAdapter ? null : getWorker();
  if (!engineAdapter && !worker) return null;
  const total = Math.min(fens.length, sanHistory.length);
  if (total === 0) return null;

  const plies: PlyAnalysis[] = [];

  for (let ply = 0; ply < total; ply++) {
    if (cancelled.value) return null;
    const fen = fens[ply];
    const history = positionHistory
      ? { baseFen: positionHistory.baseFen, moves: positionHistory.moves.slice(0, ply) }
      : undefined;
    const response = engineAdapter
      ? await analyzePositionWithEngine(engineAdapter, fen, maxTimeMs, history, cancelled.controller?.signal)
      : await requestAnalysis(worker!, fen, maxTimeMs, history);
    if (cancelled.value) return null;
    if (!response) return null;

    const game = new Chess(fen);
    const played = sanHistory[ply];
    const moverColor = game.turn();
    const playedMove = game.moves({ verbose: true }).find((m) => m.san === played);
    const bestMove = response.best
      ? response.moves.find((m) => m.from === response.best?.from && m.to === response.best?.to)
      : undefined;
    const bestScore = bestMove?.score ?? response.moves[0]?.score ?? 0;
    let playedEntry = playedMove
      ? response.moves.find(
          (m) =>
            m.from === playedMove.from &&
            m.to === playedMove.to &&
            (m.promotion ?? undefined) === (playedMove.promotion ?? undefined),
        )
      : undefined;
    // Stockfish's normal single-PV result only contains its best root move.
    // Ask it to search the played move alone when that move is not in the PV.
    // The custom engine already returns scores for every legal root move.
    if (!playedEntry && playedMove && engineAdapter) {
      const playedOnly = await analyzePositionWithEngine(
        engineAdapter,
        fen,
        maxTimeMs,
        history,
        cancelled.controller?.signal,
        [{
          from: playedMove.from,
          to: playedMove.to,
          ...(playedMove.promotion ? { promotion: playedMove.promotion } : {}),
        }],
      );
      playedEntry = playedOnly?.moves[0];
    }
    if (cancelled.value) return null;
    const scoreAvailable = Boolean(playedEntry && Number.isFinite(playedEntry.score));
    const playedScore = scoreAvailable ? playedEntry!.score : bestScore;
    const cpl =
      scoreAvailable && Number.isFinite(bestScore) && Number.isFinite(playedScore)
        ? Math.max(0, bestScore - playedScore)
        : 0;

    const isMateScore = (score: number) => Math.abs(score) >= 90000;
    const missedMate = isMateScore(bestScore) && bestScore >= 90000 && cpl > 50;
    // Only blame a move for allowing mate when avoiding it was possible:
    // if the best available score was already a forced mate against the
    // mover, the mate was unavoidable regardless of the move played.
    const allowedMate = playedScore <= -90000 && bestScore > -90000;

    const earlyQueen = playedMove?.piece === 'q' && ply < 12;

    // Brilliant: the played move is essentially the engine's best move AND
    // it gives up at least 1.5 pawns of material — measured against the
    // opponent's best reply, found by analyzing the position AFTER the played
    // move — while the evaluation stays non-negative for the mover.
    let grade = gradeFor(cpl);
    if (scoreAvailable && cpl <= 10 && response.best && playedScore >= 0 && ply + 1 < fens.length) {
      const after = new Chess(fens[ply + 1]);
      const capturedByPlayed = playedMove?.captured ? PIECE_MATERIAL[playedMove.captured] ?? 0 : 0;
      const riskyCapture = after
        .moves({ verbose: true })
        .some((m) => m.captured && (PIECE_MATERIAL[m.captured] ?? 0) - capturedByPlayed >= 150);
      if (riskyCapture) {
        const replyHistory = positionHistory
          ? { baseFen: positionHistory.baseFen, moves: positionHistory.moves.slice(0, ply + 1) }
          : undefined;
        const reply = engineAdapter
          ? await analyzePositionWithEngine(engineAdapter, fens[ply + 1], maxTimeMs, replyHistory, cancelled.controller?.signal)
          : await requestAnalysis(worker!, fens[ply + 1], maxTimeMs, replyHistory);
        const replySan = reply?.moves[0]?.san;
        const replyMove = replySan
          ? after.moves({ verbose: true }).find((m) => m.san === replySan)
          : undefined;
        if (replyMove?.captured) {
          const sacrificed = (PIECE_MATERIAL[replyMove.captured] ?? 0) - capturedByPlayed;
          if (sacrificed >= 150) grade = 'brilliant';
        }
      }
    }

    plies.push({
      grade,
      cpl,
      bestCp: bestScore,
      playedCp: playedScore,
      playedSan: played,
      bestSan: response.best ? response.moves[0]?.san ?? played : played,
      bestFrom: response.best?.from ?? '',
      bestTo: response.best?.to ?? '',
      comment: commentFor({
        ply: ply + 1,
        grade,
        san: played,
        bestSan: response.best ? response.moves[0]?.san ?? played : played,
        cpl,
        piece: playedMove?.piece ?? null,
        isCapture: Boolean(playedMove?.captured),
        gaveCheck: game.isCheck(),
        missedMate,
        allowedMate,
        earlyQueen,
        moverName: moverColor === 'w' ? 'White' : 'Black',
      }),
      isMoverWhite: moverColor === 'w',
      fenBefore: fen,
      playedFrom: playedMove?.from,
      playedTo: playedMove?.to,
      playedPromotion: playedMove?.promotion,
      scoreAvailable,
    });

    onProgress(ply + 1, total);
  }

  const whiteMoves = plies.filter((p) => p.isMoverWhite).map((p) => ({ bestCp: p.bestCp, playedCp: p.playedCp }));
  const blackMoves = plies.filter((p) => !p.isMoverWhite).map((p) => ({ bestCp: p.bestCp, playedCp: p.playedCp }));

  return {
    plies,
    accuracy: {
      w: accuracyFromMoves(whiteMoves),
      b: accuracyFromMoves(blackMoves),
    },
    counts: {
      w: gradeCounts(plies.filter((p) => p.isMoverWhite).map((p) => p.grade)),
      b: gradeCounts(plies.filter((p) => !p.isMoverWhite).map((p) => p.grade)),
    },
    opening: detectOpening(sanHistory),
    analysisStatus: 'complete',
    analysisSchemaVersion: 2,
    engine: engineAdapter?.identity.id ?? 'custom',
    engineVersion: engineAdapter?.identity.version ?? 'hey-bud-custom',
    createdAt: Date.now(),
  };
}
