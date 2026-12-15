import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';
import type { Color, PieceSymbol, Square } from 'chess.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TIME_CONTROLS, useChessGame, type GameResult } from './useChessGame';
import { opposite, undoPliesForTurn, type PositionInput } from './game/core';
import { PlayerBar } from './components/PlayerBar';
import { MoveList } from './components/MoveList';
import { GameOverModal, PromotionDialog } from './components/Modals';
import { ConfirmDialog } from './components/ConfirmDialog';
import { SettingsPanel } from './components/SettingsPanel';
import { HistoryPanel, type SavedGame } from './components/HistoryPanel';
import { CoachReportModal } from './components/CoachReportModal';
import { CoachPanel } from './components/CoachPanel';
import { analyzeGame, analyzePositionWithEngine, type GameReport } from './coach/analysis';
import {
  selectExercises,
  evaluateAttempt,
  scoreOfMove,
  ATTEMPT_ANALYZE_MS,
  MAX_ATTEMPTS,
  type CoachingExercise,
  type AttemptResult,
} from './coach/exercises';
import { THEMES, loadSettings, saveSettings, type Settings } from './settings';
import { playSound } from './sounds';
import { ExplorationPanel } from './components/ExplorationPanel';
import {
  applyExplorationMove,
  createExploration,
  isPromotionMove,
  movesForSquare,
  resetExploration,
  takebackExploration,
  turnOf,
  type ExplorationState,
} from './exploration';
import {
  nextRequestId,
  type FallbackMoveResponse,
  type PlayRequest,
} from './engine/protocol';
import {
  findLegalFallback,
  createRecoveryApplier,
  isLegalResponseMove,
  recoverBotMove,
  requestForAttempt,
  retryBudgetFromClock,
  type RecoveryAttemptResponse,
} from './engine/recovery';
import { WorkerRequestError } from './engine/workerClient';
import { createEngineManager } from './engine/engineFactory';
import { BOT_REGISTRY, getBotByLevel } from './engine/botRegistry';
import {
  MAINLINE_ID,
  appendVariationMove,
  buildLine,
  createVariationTree,
  fingerprintForGame,
  getLineMoves,
  isPromotionAt,
  legalMovesAt,
  normalizeVariationTree,
  positionForLine,
  toUciMove,
  type VariationTree,
} from './variations';

const FILES = 'abcdefgh';
const HISTORY_KEY = 'chess.history.v1';
const COACH_REPORT_SCHEMA_VERSION = 3;

const BOTS = BOT_REGISTRY;

type Opponent = 'human' | number; // number = bot level 1-8

const LAST_MOVE_STYLE = { background: 'rgba(255, 255, 51, 0.41)' };
const SELECTED_STYLE = { background: 'rgba(255, 255, 51, 0.55)' };
const CHECK_STYLE = {
  background:
    'radial-gradient(ellipse at center, rgba(255, 60, 40, 0.9) 0%, rgba(231, 0, 0, 0.55) 45%, transparent 75%)',
};
const DOT_STYLE = {
  background: 'radial-gradient(circle, rgba(0, 0, 0, 0.16) 19%, transparent 20%)',
};
const CAPTURE_STYLE = {
  background: 'radial-gradient(circle, transparent 54%, rgba(0, 0, 0, 0.16) 56%)',
};

type DevelopmentFaultMode =
  | 'retry-succeeds'
  | 'both-fail'
  | 'crash-retry-succeeds'
  | 'low-clock';

function getDevelopmentFaultMode(): DevelopmentFaultMode | null {
  const mode = new URLSearchParams(window.location.search).get('engineFault');
  return mode === 'retry-succeeds' ||
    mode === 'both-fail' ||
    mode === 'crash-retry-succeeds' ||
    mode === 'low-clock'
    ? mode
    : null;
}

function createDevelopmentIncompleteResponse(request: PlayRequest): FallbackMoveResponse {
  const move = findLegalFallback(request.fen);
  if (!move) throw new Error('Cannot inject an incomplete result for a terminal position.');
  return {
    requestId: request.requestId,
    gameId: request.gameId,
    fen: request.fen,
    type: 'move',
    mode: 'play',
    engine: 'custom',
    outcome: 'fallback',
    ...move,
    stats: { nodes: 0, elapsedMs: 0, nps: 0, depthReached: 0 },
    depthReached: 0,
    iterationCompleted: false,
    attempt: request.attempt,
  };
}

type ConfirmState =
  | { kind: 'resign' }
  | { kind: 'newGame' }
  | { kind: 'draw' }
  | { kind: 'timeControl'; minutes: number | null }
  | { kind: 'opponent'; next: Opponent }
  | { kind: 'loadGame'; game: SavedGame }
  | null;

function loadSavedGames(): SavedGame[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((candidate, index) => {
      if (!candidate || typeof candidate !== 'object') return [];
      const value = candidate as Partial<SavedGame>;
      if (typeof value.pgn !== 'string' || !value.pgn) return [];
      try {
        const loaded = new Chess();
        loaded.loadPgn(value.pgn);
        const verbose = loaded.history({ verbose: true });
        const movesUci = Array.isArray(value.movesUci) && value.movesUci.length === verbose.length
          ? value.movesUci
          : verbose.map((move) => toUciMove(move));
        const startFen = typeof value.startFen === 'string'
          ? value.startFen
          : verbose[0]?.before ?? new Chess().fen();
        return [{
          ...value,
          id: Number.isFinite(value.id) ? value.id! : Date.now() + index,
          date: typeof value.date === 'string' ? value.date : new Date().toLocaleString(),
          result: typeof value.result === 'string' ? value.result : '*',
          reason: typeof value.reason === 'string' ? value.reason : 'completed',
          moves: Number.isSafeInteger(value.moves) ? value.moves! : movesUci.length,
          startFen,
          movesUci,
          variations: normalizeVariationTree(value.variations, movesUci),
        } as SavedGame];
      } catch {
        // Preserve legacy/corrupt records for the History panel instead of
        // silently deleting a game or its saved report during migration.
        return [{
          ...value,
          id: Number.isFinite(value.id) ? value.id! : Date.now() + index,
          date: typeof value.date === 'string' ? value.date : new Date().toLocaleString(),
          result: typeof value.result === 'string' ? value.result : '*',
          reason: typeof value.reason === 'string' ? value.reason : 'unavailable',
          moves: Number.isSafeInteger(value.moves) ? value.moves! : 0,
          pgn: value.pgn,
          variations: normalizeVariationTree(value.variations, value.movesUci ?? []),
        } as SavedGame];
      }
    });
  } catch {
    return [];
  }
}

function saveSavedGames(games: SavedGame[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(games));
  } catch {
    // storage unavailable
  }
}

function savedGameFingerprint(saved: SavedGame): string | null {
  if (!saved.startFen || !saved.movesUci) return null;
  return fingerprintForGame(saved.startFen, saved.movesUci);
}

function hasValidSavedReport(saved: SavedGame): boolean {
  const report = saved.report;
  const fingerprint = savedGameFingerprint(saved);
  return Boolean(
    report &&
      report.analysisStatus === 'complete' &&
      report.analysisSchemaVersion === COACH_REPORT_SCHEMA_VERSION &&
      (report.engine === 'custom' || report.engine === 'stockfish-lite' || report.engine === 'stockfish-full') &&
      typeof report.engineVersion === 'string' &&
      fingerprint &&
      report.gameFingerprint === fingerprint,
  );
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export default function App() {
  const game = useChessGame();
  const engineManagerRef = useRef<ReturnType<typeof createEngineManager> | null>(null);
  if (!engineManagerRef.current) engineManagerRef.current = createEngineManager();
  const engineManager = engineManagerRef.current;
  const developmentFaultMode = import.meta.env.DEV ? getDevelopmentFaultMode() : null;
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [selected, setSelected] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(
    null,
  );
  const [showResultModal, setShowResultModal] = useState(true);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [savedGames, setSavedGames] = useState<SavedGame[]>(loadSavedGames);
  const [activeReviewGame, setActiveReviewGame] = useState<SavedGame | null>(null);
  const [activeLineId, setActiveLineId] = useState(MAINLINE_ID);
  const [activeLineCursor, setActiveLineCursor] = useState(0);
  const [returnReviewGame, setReturnReviewGame] = useState<SavedGame | null>(null);
  const [opponent, setOpponent] = useState<Opponent>('human');
  /**
   * The color the human controls when playing a bot. `engineColor` is always
   * the opposite. Only meaningful while `opponent` is a bot level; in
   * human-vs-human both colors are human. `playAsChoice` is the New Game
   * selector ('w' | 'b' | 'random'); `humanColor` is the resolved color for
   * the current game (kept stable for the whole game so names/undo don't
   * flicker if the user re-opens the selector mid-think).
   */
  const [playAsChoice, setPlayAsChoice] = useState<'w' | 'b' | 'random'>('w');
  const [humanColor, setHumanColor] = useState<Color>('w');
  const [report, setReport] = useState<GameReport | null>(null);
  const [botFallbackNotice, setBotFallbackNotice] = useState<{ fen: string; message: string } | null>(
    null,
  );
  const [analysisProgress, setAnalysisProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [reportOpen, setReportOpen] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Interactive training state
  const [exercises, setExercises] = useState<CoachingExercise[]>([]);
  const [currentExerciseIndex, setCurrentExerciseIndex] = useState<number | null>(null);
  const [exerciseAttemptCount, setExerciseAttemptCount] = useState<number>(0);
  const [exerciseAttemptResult, setExerciseAttemptResult] = useState<AttemptResult | null>(null);
  const [isEvaluatingAttempt, setIsEvaluatingAttempt] = useState<boolean>(false);
  const [exerciseFen, setExerciseFen] = useState<string | null>(null);
  const [exerciseLastMove, setExerciseLastMove] = useState<{ from: Square; to: Square } | null>(null);
  const [awaitingExerciseReset, setAwaitingExerciseReset] = useState<boolean>(false);

  // Free Board Exploration: disposable sandbox branched from a review position.
  // Holds its own FEN + variation; the live game, PGN, history and report are
  // never touched while it is active.
  const [exploration, setExploration] = useState<ExplorationState | null>(null);

  const cancelAnalysisRef = useRef<{ value: boolean; controller?: AbortController }>({ value: false });
  const analyzedGameKeyRef = useRef<string | null>(null);
  // Timer that snaps the board back to the exercise position after a wrong try.
  const exerciseResetTimerRef = useRef<number | null>(null);
  // Invalidates an in-flight attempt evaluation when the exercise changes.
  const attemptTokenRef = useRef(0);

  function clearExerciseResetTimer() {
    if (exerciseResetTimerRef.current !== null) {
      window.clearTimeout(exerciseResetTimerRef.current);
      exerciseResetTimerRef.current = null;
    }
  }

  useEffect(() => clearExerciseResetTimer, []);

  // Coach: analyze the active completed game, reusing only a compatible cache.
  useEffect(() => {
    if (!game.result || game.plyCount === 0) return;
    const pgn = game.getPgn();
    if (!pgn) return;
    const source = activeReviewGame ?? {
      id: 0,
      date: '',
      result: '',
      reason: '',
      moves: game.history.moves.length,
      pgn,
      startFen: game.history.baseFen,
      movesUci: game.history.moves,
      variations: createVariationTree(game.history.moves),
    } satisfies SavedGame;
    const sourceFingerprint = savedGameFingerprint(source) ?? fingerprintForGame(game.history.baseFen, game.history.moves);
    const analysisKey = `${source.id}:${sourceFingerprint}`;
    if (hasValidSavedReport(source)) {
      setReport(source.report ?? null);
      setAnalysisError(null);
      setAnalysisProgress(null);
      return;
    }
    if (analyzedGameKeyRef.current === analysisKey) return;
    analyzedGameKeyRef.current = analysisKey;
    const cancelled = { value: false, controller: new AbortController() };
    cancelAnalysisRef.current = cancelled;
    setReport(null);
    setAnalysisError(null);
    analyzeGame(
      game.positions,
      game.sanHistory,
      (done, total) => setAnalysisProgress({ done, total }),
      cancelled,
      undefined,
      game.history,
      engineManager.resolve('stockfish-lite', 'analysis'),
    )
      .then((r) => {
        if (cancelled.value) return;
        setAnalysisProgress(null);
        if (!r) {
          setAnalysisError('Coach could not complete this report. Retry from History.');
          return;
        }
        const completeReport: GameReport = {
          ...r,
          gameFingerprint: sourceFingerprint,
          analysisSchemaVersion: COACH_REPORT_SCHEMA_VERSION,
        };
        setReport(completeReport);
        setActiveReviewGame((current) => current ? { ...current, report: completeReport } : current);
        setSavedGames((games) => {
          const next = games.map((saved) => saved.id === source.id ? { ...saved, report: completeReport } : saved);
          saveSavedGames(next);
          return next;
        });
        if (!game.isReviewing && !activeReviewGame) {
          setShowResultModal(false);
          setReportOpen(true);
        }
      })
      .catch(() => {
        if (!cancelled.value) {
          setAnalysisProgress(null);
          setAnalysisError('Coach could not complete this report. Retry from History.');
        }
      });
    return () => {
      cancelled.value = true;
      cancelled.controller.abort();
    };
  }, [activeReviewGame, game.result, game.getPgn, game.positions, game.sanHistory, game.history, game.plyCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset coach + exploration state whenever a fresh game starts.
  useEffect(() => {
    if (!game.result && game.plyCount === 0) {
      cancelAnalysisRef.current.value = true;
      cancelAnalysisRef.current.controller?.abort();
      analyzedGameKeyRef.current = null;
      setReport(null);
      setActiveReviewGame(null);
      setAnalysisProgress(null);
      setAnalysisError(null);
      setReportOpen(false);
      setActiveLineId(MAINLINE_ID);
      setActiveLineCursor(0);
      clearExerciseResetTimer();
      setExercises([]);
      setCurrentExerciseIndex(null);
      setExerciseAttemptCount(0);
      setExerciseAttemptResult(null);
      setExerciseFen(null);
      setExerciseLastMove(null);
      setIsEvaluatingAttempt(false);
      setAwaitingExerciseReset(false);
      setExploration(null);
      setSelected(null);
      setPendingPromotion(null);
    }
  }, [game.result, game.plyCount]);

  // Update exercises when a new report arrives.
  // In bot games the human trains their own color's mistakes only; in two-
  // player games every mistake is a candidate.
  useEffect(() => {
    if (report && game.result) {
      const isBot = typeof opponent === 'number';
      setExercises(selectExercises(report, game.positions, isBot ? humanColor : 'w', isBot));
    } else {
      setExercises([]);
      setCurrentExerciseIndex(null);
    }
  }, [report, game.result, game.positions, opponent, humanColor]);

  const botLevel = typeof opponent === 'number' ? opponent : null;
  const botEngineId = botLevel !== null ? getBotByLevel(botLevel)?.engine ?? 'custom' : 'custom';
  const botName = botLevel !== null ? BOTS[botLevel - 1].name : null;
  // Active interactive exercise (declared early: bot/review logic below depends on it)
  const currentExercise =
    currentExerciseIndex !== null && exercises[currentExerciseIndex]
      ? exercises[currentExerciseIndex]
      : null;
  const isTrainingActive = currentExercise !== null;
  const isExploring = exploration !== null;
  const reviewTree: VariationTree | null = activeReviewGame
    ? activeReviewGame.variations ?? createVariationTree(activeReviewGame.movesUci ?? [])
    : null;
  const persistentReviewActive = Boolean(game.isReviewing && activeReviewGame && !isTrainingActive && !isExploring);
  const variationTrainingActive = returnReviewGame !== null && !game.result && !isTrainingActive;
  const reviewBaseFen = activeReviewGame?.startFen ?? game.positions[0];
  const reviewLine = reviewTree ? buildLine(reviewBaseFen, reviewTree, activeLineId) : null;
  const reviewCursor = activeLineId === MAINLINE_ID ? game.effectivePly : activeLineCursor;
  const reviewSanHistory = persistentReviewActive && reviewLine ? reviewLine.sans : game.sanHistory;
  /**
   * In a bot game the engine controls `engineColor` — always the opposite of
   * `humanColor`. In human-vs-human there is no engine seat; `sideFor` below
   * reports 'human' for both colors so every existing human-vs-human path is
   * preserved.
   */
  const engineColor: Color | null = botLevel !== null ? opposite(humanColor) : null;
  const sideFor = (color: Color): 'human' | 'engine' =>
    botLevel !== null && color === engineColor ? 'engine' : 'human';
  const botThinking =
    botLevel !== null &&
    game.turn === engineColor &&
    !game.result &&
    (!game.isReviewing || variationTrainingActive) &&
    !isExploring;

  useEffect(() => saveSettings(settings), [settings]);

  useEffect(() => {
    if (game.result) setShowResultModal(true);
  }, [game.result]);

  const activeBotAbortRef = useRef<AbortController | null>(null);
  // The operation ID cancels the whole logical turn; every worker attempt also
  // gets a distinct request ID, even when its FEN is identical.
  const botRequestRef = useRef(0);
  const gameIdRef = useRef(0);
  const clockRef = useRef(game.clock);
  clockRef.current = game.clock;
  useEffect(() => () => engineManager.dispose(), [engineManager]);

  function invalidateBotRequest() {
    botRequestRef.current += 1;
    activeBotAbortRef.current?.abort();
    activeBotAbortRef.current = null;
    engineManager.dispose(botEngineId, 'gameplay');
  }

  // The engine moves for `engineColor` whenever it is that side's turn.
  const attemptMoveRef = useRef(game.attemptMove);
  attemptMoveRef.current = game.attemptMove;
  const liveFenRef = useRef(game.fen);
  liveFenRef.current = game.fen;
  // Live reconstructable history (base FEN + UCI moves). Kept in a ref so the
  // dispatch effect reads the CURRENT line, not a stale closure. Passing the
  // real history — not a fresh new Chess(fen), which has empty history — is
  // what actually delivers repetition context to the engine.
  const historyRef = useRef(game.history);
  historyRef.current = game.history;
  useEffect(() => {
    if (botLevel === null || engineColor === null || game.result || (game.isReviewing && !variationTrainingActive)) return;
    if (game.turn !== engineColor) return;

    const requestFen = game.fen;
    const operationId = ++botRequestRef.current;
    const gameId = gameIdRef.current;
    const historyInput: PositionInput = historyRef.current;
    const controller = new AbortController();
    activeBotAbortRef.current = controller;
    const startedAt =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const isCurrent = () =>
      !controller.signal.aborted &&
      operationId === botRequestRef.current &&
      gameId === gameIdRef.current &&
      liveFenRef.current === requestFen &&
      (!clockRef.current.timed ||
        ((game.turn === 'w' ? clockRef.current.whiteMs : clockRef.current.blackMs) ?? 0) > 0);
    let hasApplied = false;
    const applyOutcome = createRecoveryApplier({
      getCurrentFen: () => liveFenRef.current,
      isCurrent,
      applyMove: (move) =>
        attemptMoveRef.current(
          move.from as Square,
          move.to as Square,
          move.promotion as PieceSymbol | undefined,
        ) !== null,
    });

    void recoverBotMove({
      level: botLevel,
      isCurrent,
      getRetryBudgetMs: (configuredBudgetMs) =>
        developmentFaultMode === 'low-clock'
          ? null
          : retryBudgetFromClock(configuredBudgetMs, clockRef.current, game.turn),
      runAttempt: async (attempt, budgetMs) => {
        const request = requestForAttempt(
          {
            mode: 'play',
            requestId: nextRequestId(),
            gameId,
            fen: requestFen,
            level: botLevel,
            history: historyInput,
          },
          attempt,
          budgetMs,
          clockRef.current,
        );
        if (developmentFaultMode === 'both-fail') {
          throw new WorkerRequestError(`Injected worker failure for attempt ${attempt}.`);
        }
        if (developmentFaultMode === 'crash-retry-succeeds' && attempt === 0) {
          engineManager.dispose(botEngineId, 'gameplay');
          throw new WorkerRequestError('Injected worker crash.');
        }
        if (
          (developmentFaultMode === 'retry-succeeds' ||
            developmentFaultMode === 'low-clock') &&
          attempt === 0
        ) {
          return createDevelopmentIncompleteResponse(request);
        }
        const engine = engineManager.resolve(botEngineId, 'gameplay');
        const result = await engine.play({ ...request, signal: controller.signal });
        let response: RecoveryAttemptResponse;
        if (result.outcome === 'terminal') {
          response = {
            ...request,
            type: 'terminal',
            mode: 'play',
            engine: result.engine.id,
            reason: 'no-legal-moves',
          };
        } else if (result.outcome === 'searched') {
          response = {
            ...request,
            type: 'move',
            mode: 'play',
            engine: result.engine.id,
            outcome: 'searched',
            from: result.move.from,
            to: result.move.to,
            ...(result.move.promotion ? { promotion: result.move.promotion } : {}),
            stats: {
              nodes: result.nodes,
              elapsedMs: result.elapsedMs,
              nps: result.elapsedMs > 0 ? Math.round(result.nodes * 1000 / result.elapsedMs) : 0,
              depthReached: result.depthReached,
            },
            depthReached: result.depthReached,
            iterationCompleted: true,
            attempt,
          };
        } else {
          response = {
            ...request,
            type: 'move',
            mode: 'play',
            engine: 'custom',
            outcome: 'fallback',
            from: result.move.from,
            to: result.move.to,
            ...(result.move.promotion ? { promotion: result.move.promotion } : {}),
            stats: {
              nodes: result.nodes,
              elapsedMs: result.elapsedMs,
              nps: result.elapsedMs > 0 ? Math.round(result.nodes * 1000 / result.elapsedMs) : 0,
              depthReached: 0,
            },
            depthReached: 0,
            iterationCompleted: false,
            attempt,
          };
        }
        if (
          response.type === 'move' &&
          !isLegalResponseMove(requestFen, response)
        ) {
          engineManager.dispose(botEngineId, 'gameplay');
          throw new WorkerRequestError('Worker returned an illegal move.');
        }
        if (
          response.type === 'terminal' &&
          new Chess(requestFen).moves({ verbose: true }).length !== 0
        ) {
          engineManager.dispose(botEngineId, 'gameplay');
          throw new WorkerRequestError('Worker reported a non-terminal position as terminal.');
        }
        return response;
      },
      getLegalFallback: () => findLegalFallback(requestFen),
    })
      .then(async (outcome) => {
        if (!isCurrent() || outcome.kind === 'discarded' || outcome.kind === 'terminal') return;
        const move =
          outcome.kind === 'searched' ? outcome.response : outcome.move;
        const now =
          typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
        const wait = Math.max(0, 500 - (now - startedAt));
        await waitWithAbort(wait, controller.signal);
        if (!isCurrent() || hasApplied) return;

        const after = new Chess(requestFen);
        after.move({ from: move.from, to: move.to, promotion: move.promotion });
        if (!applyOutcome(outcome)) return;
        hasApplied = true;

        if (outcome.kind === 'fallback') {
          setBotFallbackNotice({
            fen: after.fen(),
            message: `Legal fallback used after ${outcome.fallbackAfter}; no completed search.`,
          });
        }
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return;
        console.error('Bot engine recovery failed.', error);
        setBotFallbackNotice({
          fen: requestFen,
          message: 'Engine recovery failed; no move was applied.',
        });
      });

    return () => {
      if (botRequestRef.current === operationId) botRequestRef.current += 1;
      if (activeBotAbortRef.current === controller) activeBotAbortRef.current = null;
      controller.abort();
    };
  }, [botLevel, engineColor, game.fen, game.turn, game.result, game.isReviewing, variationTrainingActive, botEngineId]); // eslint-disable-line react-hooks/exhaustive-deps

  const bottomColor: Color = orientation === 'white' ? 'w' : 'b';
  const topColor: Color = bottomColor === 'w' ? 'b' : 'w';
  const nameFor = (color: Color) =>
    sideFor(color) === 'engine'
      ? `${BOTS[botLevel! - 1].name} (${BOTS[botLevel! - 1].rating})`
      : color === 'w'
        ? 'White'
        : 'Black';
  const topName = nameFor(topColor);
  const bottomName = nameFor(bottomColor);

  const viewedPlyAnalysis =
    report && persistentReviewActive && activeLineId === MAINLINE_ID && reviewCursor >= 1
      ? report.plies[reviewCursor - 1] ?? null
      : null;

  // (currentExercise / isTrainingActive / isExploring are declared above,
  // next to botLevel, because earlier effects depend on them.)
  // Entering training discards the sandbox — its branch anchor would go stale.
  useEffect(() => {
    if (isTrainingActive) setExploration(null);
  }, [isTrainingActive]);

  // Leaving review (new move played live) also discards the sandbox.
  useEffect(() => {
    if (!game.isReviewing) setExploration(null);
  }, [game.isReviewing]);

  // Effective board FEN and turn (exercise position wins, then exploration sandbox, then review/live)
  const displayFen =
    isTrainingActive && exerciseFen
      ? exerciseFen
      : isExploring && exploration
        ? exploration.fen
        : persistentReviewActive && reviewLine
          ? reviewLine.fens[Math.min(reviewCursor, reviewLine.fens.length - 1)]
        : game.viewFen;

  // Side to move on the displayed board.
  const activeTurn: Color = useMemo(() => {
    if (isTrainingActive && exerciseFen) {
      try {
        return new Chess(exerciseFen).turn();
      } catch {
        return game.turn;
      }
    }
    if (isExploring && exploration) {
      try {
        return turnOf(exploration.fen);
      } catch {
        return game.turn;
      }
    }
    if (persistentReviewActive) {
      try {
        return new Chess(displayFen).turn();
      } catch {
        return game.turn;
      }
    }
    return game.turn;
  }, [isTrainingActive, exerciseFen, isExploring, exploration, persistentReviewActive, displayFen, game.turn]);

  // The board is interactive on the human's turn, or in training mode while the
  // current exercise still accepts an attempt (not evaluating / not snapping back).
  const exerciseSolved =
    exerciseAttemptResult?.status === 'success' || exerciseAttemptResult?.status === 'exhausted';
  const interactive = isTrainingActive
    ? !isEvaluatingAttempt &&
      !awaitingExerciseReset &&
      !exerciseSolved &&
      !pendingPromotion &&
      exerciseAttemptCount < MAX_ATTEMPTS
    : isExploring
      ? !pendingPromotion
      : persistentReviewActive
        ? !pendingPromotion
      : !game.isReviewing &&
      !game.result &&
      !pendingPromotion &&
      // During a bot game the human may move only on their own turn — i.e.
      // never while it is the engine's color to move.
      !(botLevel !== null && game.turn === engineColor);
  const theme = THEMES[settings.theme];

  const checkSquare = useMemo(() => {
    let checked: Chess;
    try {
      checked = new Chess(displayFen);
    } catch {
      return null;
    }
    if (!checked.isCheck()) return null;
    const king = checked.turn() === 'w' ? 'K' : 'k';
    const rows = displayFen.split(' ')[0].split('/');
    for (let r = 0; r < 8; r++) {
      let file = 0;
      for (const ch of rows[r]) {
        if (/\d/.test(ch)) {
          file += Number(ch);
          continue;
        }
        if (ch === king) return `${FILES[file]}${8 - r}` as Square;
        file++;
      }
    }
    return null;
  }, [displayFen]);

  const legalTargets = useMemo(() => {
    if (!selected || !interactive || !settings.showLegalMoves) {
      return new Map<string, boolean>();
    }
    const map = new Map<string, boolean>();
    if (isTrainingActive && exerciseFen) {
      try {
        const testGame = new Chess(exerciseFen);
        for (const m of testGame.moves({ square: selected, verbose: true })) {
          map.set(m.to, Boolean(m.captured));
        }
      } catch {
        // invalid fen
      }
    } else if (isExploring && exploration) {
      for (const m of movesForSquare(exploration.fen, selected)) {
        map.set(m.to, Boolean(m.captured));
      }
    } else if (persistentReviewActive && reviewTree && reviewLine) {
      for (const move of legalMovesAt(reviewBaseFen, reviewTree, activeLineId, reviewCursor, selected)) {
        map.set(move.to, Boolean(move.captured));
      }
    } else {
      for (const move of game.movesFor(selected)) {
        map.set(move.to, Boolean(move.captured));
      }
    }
    return map;
  }, [selected, interactive, settings.showLegalMoves, isTrainingActive, exerciseFen, isExploring, exploration, persistentReviewActive, reviewTree, reviewLine, reviewBaseFen, activeLineId, reviewCursor, game.movesFor, game.fen]); // eslint-disable-line react-hooks/exhaustive-deps

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};
    const lastM = isTrainingActive
      ? exerciseLastMove
      : isExploring
        ? exploration?.lastMove
        : persistentReviewActive && reviewLine && reviewCursor > 0
          ? reviewLine.moves[reviewCursor - 1]
          : game.viewMove;
    if (lastM) {
      styles[lastM.from] = LAST_MOVE_STYLE;
      styles[lastM.to] = LAST_MOVE_STYLE;
    }
    if (selected) {
      styles[selected] = SELECTED_STYLE;
      for (const [square, isCapture] of legalTargets) {
        styles[square] = isCapture ? CAPTURE_STYLE : DOT_STYLE;
      }
    }
    if (checkSquare) styles[checkSquare] = CHECK_STYLE;
    return styles;
  }, [isTrainingActive, exerciseLastMove, isExploring, exploration, persistentReviewActive, reviewLine, reviewCursor, game.viewMove, selected, legalTargets, checkSquare]);

  const coachArrows = useMemo(() => {
    // Exploration is a move sandbox, not a coached review — never draw arrows.
    if (isExploring) return [];
    if (isTrainingActive && currentExercise) {
      if (exerciseSolved && currentExercise.bestFrom && currentExercise.bestTo) {
        return [
          {
            startSquare: currentExercise.bestFrom,
            endSquare: currentExercise.bestTo,
            color: 'rgba(38, 194, 163, 0.85)',
          },
        ];
      }
      return [];
    }

    if (!viewedPlyAnalysis || !viewedPlyAnalysis.bestFrom) return [];
    return [
      {
        startSquare: viewedPlyAnalysis.bestFrom,
        endSquare: viewedPlyAnalysis.bestTo,
        color: 'rgba(38, 194, 163, 0.85)',
      },
    ];
  }, [isExploring, isTrainingActive, currentExercise, exerciseSolved, viewedPlyAnalysis]);

  // Sounds
  useEffect(() => {
    const event = game.lastMoveEvent;
    if (!event) return;
    if (event.mate) return; // game-end sound covers checkmate
    if (event.check) playSound('check', settings.muted);
    else if (event.captured) playSound('capture', settings.muted);
    else playSound('move', settings.muted);
  }, [game.lastMoveEvent, settings.muted]);

  useEffect(() => {
    if (game.result) playSound('gameend', settings.muted);
  }, [game.result, settings.muted]);

  const lowTimeRef = useRef(false);
  useEffect(() => {
    const low =
      game.result === null &&
      game.plyCount > 0 &&
      game.startMinutes !== null &&
      game.clocks[game.turn] <= 10_000 &&
      game.clocks[game.turn] > 0;
    if (low && !lowTimeRef.current) playSound('lowtime', settings.muted);
    lowTimeRef.current = low;
  }, [game.clocks, game.turn, game.result, game.plyCount, game.startMinutes, settings.muted]);

  // Save finished games to history
  const savedPgnRef = useRef<string | null>(null);
  useEffect(() => {
    if (!game.result) return;
    const pgn = game.getPgn();
    if (!pgn || savedPgnRef.current === pgn) return;
    savedPgnRef.current = pgn;
    const entry: SavedGame = {
      id: Date.now(),
      date: new Date().toLocaleString(),
      result:
        game.result.winner === 'w' ? '1-0' : game.result.winner === 'b' ? '0-1' : '½-½',
      reason: game.result.reason,
      moves: game.plyCount,
      pgn,
      startFen: game.history.baseFen,
      movesUci: game.history.moves,
      variations: createVariationTree(game.history.moves),
      report: report ?? undefined,
    };
    setActiveReviewGame(entry);
    setActiveLineId(MAINLINE_ID);
    setActiveLineCursor(0);
    setSavedGames((prev) => {
      const next = [entry, ...prev].slice(0, 20);
      saveSavedGames(next);
      return next;
    });
  }, [game.result, game.getPgn, game.plyCount, report]);

  // Attach the coach report to the saved history entry once analysis completes.
  useEffect(() => {
    if (!report || !game.result) return;
    const pgn = game.getPgn();
    setSavedGames((prev) => {
    const next = prev.map((g) => (g.pgn === pgn ? { ...g, report } : g));
      saveSavedGames(next);
    setActiveReviewGame((current) => current?.pgn === pgn ? { ...current, report } : current);
      return next;
    });
  }, [report, game.result, game.getPgn]);

  // Keyboard navigation (disabled while training owns the board, and while
  // exploring — arrows there would yank the branch anchor out from under the
  // sandbox; the panel's Reset/Exit buttons own navigation instead).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isTrainingActive || isExploring) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (persistentReviewActive && activeLineId !== MAINLINE_ID) {
          setActiveLineCursor((cursor) => Math.max(0, cursor - 1));
        } else {
          game.step(-1);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (persistentReviewActive && activeLineId !== MAINLINE_ID && reviewLine) {
          setActiveLineCursor((cursor) => Math.min(reviewLine.moves.length, cursor + 1));
        } else {
          game.step(1);
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (persistentReviewActive && activeLineId !== MAINLINE_ID) setActiveLineCursor(0);
        else game.goToPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        if (persistentReviewActive && activeLineId !== MAINLINE_ID && reviewLine) {
          setActiveLineCursor(reviewLine.moves.length);
        } else {
          game.goToLive();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [game.step, game.goToPly, game.goToLive, isTrainingActive, isExploring, persistentReviewActive, activeLineId, reviewLine]);

  function resetExerciseAttemptState() {
    setExerciseAttemptCount(0);
    setExerciseAttemptResult(null);
    setIsEvaluatingAttempt(false);
    setAwaitingExerciseReset(false);
    setPendingPromotion(null);
    setSelected(null);
  }

  /** Opens the exercise at `index`, restoring the position before the mistake. */
  function startExercise(index: number) {
    const exercise = exercises[index];
    if (!exercise) return;
    attemptTokenRef.current += 1; // drop any in-flight evaluation
    clearExerciseResetTimer();
    resetExerciseAttemptState();
    setCurrentExerciseIndex(index);
    setExerciseFen(exercise.fenBefore);
    setExerciseLastMove(null);
    setReportOpen(false);
    setShowResultModal(false);
  }

  /** Leaves training and returns to the untouched post-game review. */
  function exitTraining() {
    attemptTokenRef.current += 1; // drop any in-flight evaluation
    clearExerciseResetTimer();
    resetExerciseAttemptState();
    setCurrentExerciseIndex(null);
    setExerciseFen(null);
    setExerciseLastMove(null);
  }

  function selectReviewLine(lineId: string) {
    if (!reviewTree) return;
    const nextLine = buildLine(reviewBaseFen, reviewTree, lineId);
    setActiveLineId(lineId);
    setActiveLineCursor(nextLine.moves.length);
    game.goToPly(0);
    setSelected(null);
    setPendingPromotion(null);
  }

  function goToReviewPly(ply: number) {
    if (activeLineId === MAINLINE_ID) {
      game.goToPly(ply);
      return;
    }
    setActiveLineCursor(Math.max(0, Math.min(ply, reviewLine?.moves.length ?? 0)));
  }

  function continueAgainstBotFromReview() {
    if (!activeReviewGame || !reviewTree || !reviewLine) return;
    const board = positionForLine(reviewBaseFen, reviewTree, activeLineId, reviewCursor);
    const pgnBoard = new Chess(reviewBaseFen);
    pgnBoard.header('SetUp', '1');
    pgnBoard.header('FEN', reviewBaseFen);
    for (const move of reviewLine.moves.slice(0, reviewCursor)) {
      pgnBoard.move({ from: move.from, to: move.to, promotion: move.promotion });
    }
    const source = activeReviewGame;
    const chosenBot = botLevel ?? 8;
    setReturnReviewGame(source);
    setActiveReviewGame(null);
    setActiveLineId(MAINLINE_ID);
    setActiveLineCursor(0);
    setReportOpen(false);
    setShowResultModal(false);
    setOpponent(chosenBot);
    setHumanColor(board.turn());
    setOrientation(board.turn() === 'w' ? 'white' : 'black');
    gameIdRef.current += 1;
    invalidateBotRequest();
    game.loadGame(pgnBoard.pgn());
    game.goToLive();
  }

  function playCoachBestAsVariation() {
    if (!persistentReviewActive || activeLineId !== MAINLINE_ID || !viewedPlyAnalysis || !reviewTree) return;
    const branchPly = Math.max(0, reviewCursor - 1);
    const result = appendVariationMove(
      reviewBaseFen,
      reviewTree,
      MAINLINE_ID,
      branchPly,
      {
        from: viewedPlyAnalysis.bestFrom as Square,
        to: viewedPlyAnalysis.bestTo as Square,
      },
    );
    if (!result) return;
    persistVariationTree(result.tree);
    setActiveLineId(result.lineId);
    setActiveLineCursor(result.cursor);
    game.goToPly(0);
    setSelected(null);
  }

  function returnToReview() {
    const source = returnReviewGame;
    if (!source) return;
    setReturnReviewGame(null);
    applyLoadedGame(source);
  }

  /** Branches a disposable sandbox from the currently reviewed position. */
  function enterExploration() {
    if (isTrainingActive || isExploring) return;
    if (!game.isReviewing) return;
    setSelected(null);
    setPendingPromotion(null);
    setShowResultModal(false);
    setReportOpen(false);
    setExploration(createExploration(game.viewFen, game.effectivePly));
  }

  /** Returns to the exact branching position and clears the variation. */
  function resetExplorationState() {
    setExploration((prev) => {
      if (!prev) return prev;
      setSelected(null);
      setPendingPromotion(null);
      return resetExploration(prev);
    });
  }

  /** Exits the sandbox; the original review ply/selection/analysis is intact. */
  function exitExploration() {
    setExploration((prev) => {
      if (prev) game.goToPly(prev.startPly);
      return null;
    });
    setSelected(null);
    setPendingPromotion(null);
  }

  /**
   * Scores the user's attempt with the existing engine worker: the position
   * *before* the original move is analyzed once and the played move's exact
   * score is read from the same completed iteration, so it is directly
   * comparable with the `bestCp` stored on the exercise.
   */
  async function evaluateExerciseMove(from: Square, to: Square, promotion?: PieceSymbol) {
    if (!currentExercise || isEvaluatingAttempt || !exerciseFen) return;

    // The attempt is validated with chess.js against the exercise position, so
    // only legal moves reach the engine.
    const board = new Chess(exerciseFen);
    let playedSan: string;
    try {
      playedSan = board.move({ from, to, promotion: promotion ?? 'q' }).san;
    } catch {
      return;
    }

    attemptTokenRef.current += 1;
    const token = attemptTokenRef.current;
    const exercise = currentExercise;

    setIsEvaluatingAttempt(true);
    setSelected(null);
    setPendingPromotion(null);
    setExerciseLastMove({ from, to });
    setExerciseFen(board.fen());

    const analysisEngine = engineManager.resolve('stockfish-lite', 'analysis');
    const response = await analyzePositionWithEngine(
      analysisEngine,
      exercise.fenBefore,
      ATTEMPT_ANALYZE_MS,
    );

    // The user navigated away / a new game started while the engine was thinking.
    if (attemptTokenRef.current !== token) return;

    const playedScore = scoreOfMove(response?.moves, playedSan);
    const freshBestCp = response?.moves?.[0]?.score;
    const attemptNumber = exerciseAttemptCount + 1;
    const result = evaluateAttempt(playedSan, playedScore, exercise, attemptNumber, freshBestCp);

    setExerciseAttemptCount(attemptNumber);
    setExerciseAttemptResult(result);
    setIsEvaluatingAttempt(false);
    playSound(result.status === 'success' ? 'move' : 'capture', settings.muted);

    if (result.status === 'retry') {
      // Show the attempted move briefly, then hand the board back for another try.
      setAwaitingExerciseReset(true);
      clearExerciseResetTimer();
      exerciseResetTimerRef.current = window.setTimeout(() => {
        exerciseResetTimerRef.current = null;
        if (attemptTokenRef.current !== token) return;
        setExerciseFen(exercise.fenBefore);
        setExerciseLastMove(null);
        setAwaitingExerciseReset(false);
      }, 1200);
    }
  }

  /** Applies one sandbox move (with sound); illegal moves leave state untouched. */
  function applySandboxMove(from: Square, to: Square, promotion?: PieceSymbol) {
    const before = exploration;
    if (!before) return;
    const prevFen = before.fen;
    const next = applyExplorationMove(before, from, to, promotion);
    if (next === before) return; // illegal — piece snaps back
    setExploration(next);
    setSelected(null);
    try {
      const probe = new Chess(next.fen);
      if (probe.isCheckmate() || probe.isDraw()) playSound('gameend', settings.muted);
      else if (probe.isCheck()) playSound('check', settings.muted);
      else {
        const moved = new Chess(prevFen).move({ from, to, promotion });
        playSound(moved.captured ? 'capture' : 'move', settings.muted);
      }
    } catch {
      // sound is best-effort
    }
  }

  function persistVariationTree(nextTree: VariationTree) {
    setActiveReviewGame((current) => {
      if (!current) return current;
      const next = { ...current, variations: nextTree };
      setSavedGames((games) => {
        const updated = games.map((saved) => saved.id === next.id ? next : saved);
        saveSavedGames(updated);
        return updated;
      });
      return next;
    });
  }

  function applyPersistentReviewMove(from: Square, to: Square, promotion?: PieceSymbol): boolean {
    if (!persistentReviewActive || !reviewTree) return false;
    const board = positionForLine(reviewBaseFen, reviewTree, activeLineId, reviewCursor);
    let move: ReturnType<Chess['move']>;
    try {
      move = board.move({ from, to, promotion });
    } catch {
      return false;
    }
    const result = appendVariationMove(
      reviewBaseFen,
      reviewTree,
      activeLineId,
      reviewCursor,
      toUciMove(move),
    );
    if (!result) return false;
    persistVariationTree(result.tree);
    setActiveLineId(result.lineId);
    setActiveLineCursor(result.cursor);
    game.goToPly(0);
    setSelected(null);
    if (board.isCheckmate() || board.isDraw()) playSound('gameend', settings.muted);
    else if (board.isCheck()) playSound('check', settings.muted);
    else playSound(move.captured ? 'capture' : 'move', settings.muted);
    return true;
  }

  function tryMove(from: Square, to: Square): boolean {
    if (isTrainingActive) {
      if (!exerciseFen) return false;
      const board = new Chess(exerciseFen);
      const candidates = board
        .moves({ square: from, verbose: true })
        .filter((m) => m.to === to);
      if (candidates.length === 0) return false;
      if (candidates.some((m) => m.promotion)) {
        setPendingPromotion({ from, to });
        return false;
      }
      void evaluateExerciseMove(from, to);
      setSelected(null);
      return true;
    }

    if (isExploring && exploration) {
      if (isPromotionMove(exploration.fen, from, to)) {
        setPendingPromotion({ from, to });
        return false;
      }
      const before = exploration;
      const next = applyExplorationMove(before, from, to);
      if (next === before) return false; // illegal — piece snaps back
      applySandboxMove(from, to);
      return true;
    }

    if (persistentReviewActive) {
      if (isPromotionAt(reviewBaseFen, reviewTree!, activeLineId, reviewCursor, from, to)) {
        setPendingPromotion({ from, to });
        return false;
      }
      return applyPersistentReviewMove(from, to);
    }

    if (game.isPromotion(from, to)) {
      setPendingPromotion({ from, to });
      return false;
    }
    const moved = game.attemptMove(from, to);
    if (moved) setSelected(null);
    return Boolean(moved);
  }

  function handleSquareClick({
    piece,
    square,
  }: {
    piece: { pieceType: string } | null;
    square: string;
  }) {
    const sq = square as Square;
    if (!interactive) return;
    // Exploration: either side may be played, so accept any piece selection.
    if (isExploring) {
      if (selected && legalTargets.has(sq)) {
        tryMove(selected, sq);
        setSelected(null);
        return;
      }
      if (!piece) {
        setSelected(null);
        return;
      }
      setSelected(sq === selected ? null : sq);
      return;
    }
    if (selected && legalTargets.has(sq)) {
      tryMove(selected, sq);
      setSelected(null);
      return;
    }
    const pieceColor = piece ? (piece.pieceType[0] as Color) : null;
    if (pieceColor === activeTurn) {
      setSelected(sq === selected ? null : sq);
    } else {
      setSelected(null);
    }
  }

  function handlePieceDrop({
    piece,
    sourceSquare,
    targetSquare,
  }: {
    piece: { pieceType: string };
    sourceSquare: string;
    targetSquare: string | null;
  }) {
    if (!interactive || !targetSquare) return false;
    // Exploration: both colors are draggable — the sandbox owns the turn.
    if (!isExploring && piece.pieceType[0] !== activeTurn) return false;
    return tryMove(sourceSquare as Square, targetSquare as Square);
  }

  function handlePromotionSelect(piece: PieceSymbol) {
    if (pendingPromotion) {
      if (isTrainingActive) {
        void evaluateExerciseMove(pendingPromotion.from, pendingPromotion.to, piece);
      } else if (isExploring) {
        applySandboxMove(pendingPromotion.from, pendingPromotion.to, piece);
      } else {
        game.attemptMove(pendingPromotion.from, pendingPromotion.to, piece);
        setSelected(null);
      }
    }
    setPendingPromotion(null);
  }

  function handleUndo() {
    // In exploration, take back one sandbox move (original game untouched).
    if (isExploring) {
      setExploration((prev) => (prev ? takebackExploration(prev) : prev));
      setSelected(null);
      setPendingPromotion(null);
      return;
    }
    if (botLevel !== null && engineColor !== null) {
      // Vs a bot, undo back to the human's turn: the engine's reply AND the
      // human's own move. `undoPliesForTurn` derives the exact ply count from
      // the real mover-color history, so it is correct whether the engine
      // opened as White (human just replied as Black) or the human is mid-move.
      // Invalidate any in-flight engine reply BEFORE undoing so a stale
      // bestmove can never land on the rolled-back position.
      invalidateBotRequest();
      const plies = undoPliesForTurn(game.moveColors, humanColor);
      for (let i = 0; i < plies; i++) game.undo();
    } else {
      game.undo();
    }
  }

  function requestNewGame() {
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'newGame' });
    } else {
      startNewGame();
    }
  }

  /**
   * Resolve the "play as" selector into a concrete color for this game.
   * 'random' picks a side; explicit 'w'/'b' is honored directly.
   */
  function resolvePlayAs(choice: 'w' | 'b' | 'random'): Color {
    if (choice === 'random') return Math.random() < 0.5 ? 'w' : 'b';
    return choice;
  }

  /**
   * Begin a fresh game: resolve the human's color, orient the board to it,
   * invalidate any in-flight bot request (new game = new gameId), then reset.
   * `bot` is the opponent the game is about to use (a bot level or 'human') —
   * in human-vs-human there is no engine seat, so color/orientation are left
   * alone to preserve the existing 2P experience.
   */
  function startNewGame(minutes?: number | null, bot: Opponent = opponent) {
    cancelAnalysisRef.current.value = true;
    setReturnReviewGame(null);
    setActiveReviewGame(null);
    if (typeof bot === 'number') {
      const color = resolvePlayAs(playAsChoice);
      setHumanColor(color);
      // A bot game reads most naturally with the human's pieces at the bottom.
      // (Flip Board remains available for free re-orientation.)
      setOrientation(color === 'w' ? 'white' : 'black');
    }
    gameIdRef.current += 1; // invalidate pending engine responses
    invalidateBotRequest();
    game.newGame(minutes);
  }

  function switchOpponent(next: Opponent) {
    if (next === opponent) return;
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'opponent', next });
      return;
    }
    setOpponent(next);
    startNewGame(undefined, next);
  }

  function handleRematch() {
    // Swap colors for the rematch, then start a fresh game.
    const next = humanColor === 'w' ? 'b' : 'w';
    setHumanColor(next);
    setOrientation(next === 'w' ? 'white' : 'black');
    gameIdRef.current += 1;
    invalidateBotRequest();
    game.newGame();
    setShowResultModal(true);
  }

  function handleTimeControl(minutes: number | null) {
    if (minutes === game.startMinutes && game.plyCount === 0) return;
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'timeControl', minutes });
    } else {
      startNewGame(minutes);
    }
  }

  function resultFromSaved(saved: SavedGame): NonNullable<GameResult> {
    const winner: Color | null =
      saved.result === '1-0' ? 'w' : saved.result === '0-1' ? 'b' : null;
    return {
      winner,
      reason: saved.reason as 'checkmate' | 'resignation' | 'timeout' | 'agreement',
    };
  }

  function handleLoadGame(saved: SavedGame) {
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'loadGame', game: saved });
    } else {
      applyLoadedGame(saved);
    }
  }

  function handleReviewCoach(saved: SavedGame) {
    handleLoadGame(saved);
  }

  function retryCoachAnalysis() {
    cancelAnalysisRef.current.value = true;
    analyzedGameKeyRef.current = null;
    setAnalysisError(null);
    setReport(null);
    setActiveReviewGame((current) => current ? { ...current, report: undefined } : current);
  }

  /** Load a saved PGN into a fresh context, invalidating any pending engine request. */
  function applyLoadedGame(saved: SavedGame) {
    cancelAnalysisRef.current.value = true;
    gameIdRef.current += 1;
    invalidateBotRequest();
    try {
      game.loadGame(saved.pgn, resultFromSaved(saved));
    } catch {
      setAnalysisError('This historical game could not be reconstructed from its saved PGN.');
      return;
    }
    savedPgnRef.current = saved.pgn;
    const normalized: SavedGame = {
      ...saved,
      startFen: saved.startFen ?? new Chess().fen(),
      movesUci: saved.movesUci ?? [],
      variations: normalizeVariationTree(saved.variations, saved.movesUci ?? []),
    };
    setActiveReviewGame(normalized);
    setReturnReviewGame(null);
    analyzedGameKeyRef.current = null;
    setReport(hasValidSavedReport(normalized) ? normalized.report ?? null : null);
    setAnalysisError(null);
    setAnalysisProgress(null);
    setReportOpen(Boolean(hasValidSavedReport(normalized)));
    setActiveLineId(MAINLINE_ID);
    setActiveLineCursor(0);
    setExploration(null);
    setSelected(null);
  }

  function confirmAction() {
    if (!confirmState) return;
    if (confirmState.kind === 'resign') {
      invalidateBotRequest();
      game.resign(game.turn);
    }
    else if (confirmState.kind === 'newGame') startNewGame();
    else if (confirmState.kind === 'draw') {
      invalidateBotRequest();
      game.agreeDraw();
    }
    else if (confirmState.kind === 'timeControl') startNewGame(confirmState.minutes);
    else if (confirmState.kind === 'opponent') {
      setOpponent(confirmState.next);
      startNewGame(undefined, confirmState.next);
    } else if (confirmState.kind === 'loadGame') {
      applyLoadedGame(confirmState.game);
    }
    setConfirmState(null);
  }

  const trainingStatus =
    exerciseAttemptResult?.status === 'success'
      ? 'Practice — well played!'
      : exerciseAttemptResult?.status === 'exhausted'
        ? 'Practice — solution revealed'
        : isEvaluatingAttempt
          ? 'Practice — checking your move…'
          : `Practice ${(currentExerciseIndex ?? 0) + 1} of ${exercises.length} — what would you play?`;

  const explorationStatus = exploration
    ? `Exploring — ${turnOf(exploration.fen) === 'w' ? 'White' : 'Black'} to move${
        exploration.terminal === 'checkmate'
          ? ' — checkmate'
          : exploration.terminal === 'stalemate'
            ? ' — stalemate'
            : exploration.terminal === 'draw'
              ? ' — drawn position'
              : ''
      }`
    : null;

  const status = isTrainingActive
    ? trainingStatus
    : isExploring && explorationStatus
      ? explorationStatus
      : persistentReviewActive
      ? `Reviewing ${activeLineId === MAINLINE_ID ? 'mainline' : 'variation'} move ${reviewCursor} of ${reviewLine?.moves.length ?? 0}`
      : game.result
        ? game.result.winner === null
          ? `Draw — ${game.result.reason}`
          : `${game.result.winner === 'w' ? 'White' : 'Black'} wins by ${game.result.reason}`
        : botFallbackNotice?.fen === game.fen
          ? botFallbackNotice.message
          : botThinking
          ? `${botName} is thinking…`
          : botLevel !== null
            ? `Your move${game.inCheck ? ' — Check!' : ''}`
            : `${game.turn === 'w' ? 'White' : 'Black'} to move${game.inCheck ? ' — Check!' : ''}`;

  const confirmCopy: Record<string, { title: string; message: string; label: string; danger: boolean }> = {
    resign: {
      title: 'Resign',
      message: `Resign as ${game.turn === 'w' ? 'White' : 'Black'}? The game will end.`,
      label: 'Resign',
      danger: true,
    },
    newGame: {
      title: 'New game',
      message: 'Start a new game? The current game will be abandoned.',
      label: 'New game',
      danger: true,
    },
    draw: {
      title: 'Draw',
      message: 'Does your opponent agree to a draw?',
      label: 'Agree to draw',
      danger: false,
    },
    timeControl: {
      title: 'Change time control',
      message: 'Start a new game with the selected time control?',
      label: 'New game',
      danger: true,
    },
    opponent: {
      title: 'Change opponent',
      message: 'Start a new game with the selected opponent?',
      label: 'New game',
      danger: true,
    },
    loadGame: {
      title: 'Load archived game',
      message: 'Start a new game? The current game will be abandoned.',
      label: 'Load game',
      danger: true,
    },
  };

  return (
    <main className='layout'>
      <div className='board-col'>
        <PlayerBar
          color={topColor}
          name={topName}
          captured={topColor === 'w' ? game.captured.byWhite : game.captured.byBlack}
          advantage={
            topColor === 'w' ? Math.max(0, game.materialDiff) : Math.max(0, -game.materialDiff)
          }
          clockMs={game.startMinutes === null ? null : game.clocks[topColor]}
          active={game.turn === topColor && !game.result && game.plyCount > 0}
        />
        <div className='board-frame'>
          <Chessboard
            options={{
              id: 'local-chess',
              position: displayFen,
              boardOrientation: orientation,
              squareStyles,
              arrows: coachArrows,
              showNotation: settings.showNotation,
              darkSquareStyle: { backgroundColor: theme.dark },
              lightSquareStyle: { backgroundColor: theme.light },
              canDragPiece: ({ piece }) =>
                interactive && (isExploring ? true : piece.pieceType[0] === activeTurn),
              onPieceDrop: handlePieceDrop,
              onSquareClick: handleSquareClick,
            }}
          />
        </div>
        <PlayerBar
          color={bottomColor}
          name={bottomName}
          captured={bottomColor === 'w' ? game.captured.byWhite : game.captured.byBlack}
          advantage={
            bottomColor === 'w'
              ? Math.max(0, game.materialDiff)
              : Math.max(0, -game.materialDiff)
          }
          clockMs={game.startMinutes === null ? null : game.clocks[bottomColor]}
          active={game.turn === bottomColor && !game.result && game.plyCount > 0}
        />
      </div>

      <aside className='sidebar'>
        <div className={`status-bar ${game.inCheck && !game.result ? 'status-check' : ''}`}>
          <span className={`status-dot ${game.result ? 'status-idle' : 'status-live'}`} />
          <span className='status-text'>{status}</span>
          {analysisProgress && (
            <span className='analysis-chip'>
              Analyzing {analysisProgress.done}/{analysisProgress.total}
            </span>
          )}
          {persistentReviewActive && !isExploring && (
            <button className='review-chip' onClick={game.goToLive}>
              Live
            </button>
          )}
          {game.result && report && !isExploring && (
            <button
              className='review-chip coach-chip'
              onClick={() => setReportOpen(true)}
              title='Coach report'
            >
              🎓
            </button>
          )}
          {game.result && report && exercises.length > 0 && !isTrainingActive && !isExploring && (
            <button
              className='review-chip training-chip'
              onClick={() => startExercise(0)}
              title={`Practice mistakes (${exercises.length})`}
            >
              🎯 {exercises.length}
            </button>
          )}
          <button
            className='gear-btn'
            onClick={() => setSettingsOpen((open) => !open)}
            aria-label='Settings'
          >
            ⚙
          </button>
          {settingsOpen && (
            <SettingsPanel
              settings={settings}
              onChange={setSettings}
              onClose={() => setSettingsOpen(false)}
            />
          )}
        </div>
        <MoveList
          sanHistory={reviewSanHistory}
          effectivePly={persistentReviewActive ? reviewCursor : game.effectivePly}
          onGoToPly={goToReviewPly}
          plies={isTrainingActive || activeLineId !== MAINLINE_ID ? undefined : report?.plies}
        />
        {persistentReviewActive && reviewTree && (
          <div className='chips-row variation-lines' aria-label='Review lines'>
            <span className='chips-label'>Line</span>
            <button
              className={`chip ${activeLineId === MAINLINE_ID ? 'chip-active' : ''}`}
              onClick={() => selectReviewLine(MAINLINE_ID)}
            >
              Mainline
            </button>
            {Object.values(reviewTree.variations).map((line) => (
              <button
                key={line.id}
                className={`chip ${activeLineId === line.id ? 'chip-active' : ''}`}
                onClick={() => selectReviewLine(line.id)}
                title={`Branch from ${line.parentLineId === MAINLINE_ID ? 'mainline' : 'variation'} move ${line.parentPly}`}
              >
                {line.name ?? `Variation ${line.id.slice(-4)}`}
              </button>
            ))}
            <button className='chip chip-wide' onClick={continueAgainstBotFromReview}>
              Continue vs {botName ?? 'Maximus'}
            </button>
          </div>
        )}
        {((persistentReviewActive && (report || analysisProgress || analysisError)) || isTrainingActive) && !isExploring && (
          <CoachPanel
            effectivePly={persistentReviewActive ? reviewCursor : game.effectivePly}
            plyAnalysis={viewedPlyAnalysis}
            analyzing={analysisProgress !== null}
            exercise={currentExercise}
            exerciseIndex={currentExerciseIndex ?? 0}
            totalExercises={exercises.length}
            attemptCount={exerciseAttemptCount}
            attemptResult={exerciseAttemptResult}
            isEvaluating={isEvaluatingAttempt}
            onPrevExercise={() => startExercise((currentExerciseIndex ?? 0) - 1)}
            onNextExercise={() => startExercise((currentExerciseIndex ?? 0) + 1)}
            onExitExercise={exitTraining}
            analysisError={analysisError}
            onRetryAnalysis={retryCoachAnalysis}
            onPlayBest={playCoachBestAsVariation}
          />
        )}
        {isExploring && exploration && (
          <ExplorationPanel
            exploration={exploration}
            onReset={resetExplorationState}
            onExit={exitExploration}
          />
        )}
        {persistentReviewActive && !isTrainingActive && !isExploring && (
          <div className='chips-row' aria-label='Explore position'>
            <span className='chips-label'>Review</span>
            <button className='chip chip-wide' onClick={enterExploration} title='Experiment with this position without changing the game'>
              🧪 Explore this position
            </button>
          </div>
        )}
        <div className='chips-row' aria-label='Opponent'>
          <span className='chips-label'>Opponent</span>
          <button
            className={`chip ${opponent === 'human' ? 'chip-active' : ''}`}
            onClick={() => switchOpponent('human')}
            title='Two players on this device'
          >
            2P
          </button>
          {BOTS.map((bot, i) => (
            <button
              key={bot.name}
              className={`chip ${opponent === i + 1 ? 'chip-active' : ''}`}
              onClick={() => switchOpponent(i + 1)}
              title={`${bot.name} — ${bot.rating}`}
            >
              {i + 1}
            </button>
          ))}
        </div>
        <div className='chips-row' aria-label='Time control'>
          <span className='chips-label'>Clock</span>
          {TIME_CONTROLS.map((minutes) => (
            <button
              key={String(minutes)}
              className={`chip ${game.startMinutes === minutes ? 'chip-active' : ''}`}
              onClick={() => handleTimeControl(minutes)}
            >
              {minutes === null ? '∞' : minutes}
            </button>
          ))}
        </div>
        {botLevel !== null && (
          <div className='chips-row' aria-label='Play as'>
            <span className='chips-label'>Play as</span>
            {(
              [
                ['w', 'White'],
                ['b', 'Black'],
                ['random', 'Random'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                className={`chip ${playAsChoice === value ? 'chip-active' : ''}`}
                onClick={() => setPlayAsChoice(value)}
                title={
                  value === 'random'
                    ? 'Random color each new game'
                    : `Play ${label} against ${botName ?? 'the bot'} — applies on next New Game`
                }
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className='controls'>
          {returnReviewGame && (
            <button className='btn btn-secondary btn-wide' onClick={returnToReview}>
              Return to review
            </button>
          )}
          <button className='btn btn-primary' onClick={requestNewGame}>
            New Game
          </button>
          <button
            className='btn btn-secondary'
            onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          >
            Flip Board
          </button>
          <button
            className='btn btn-secondary'
            onClick={handleUndo}
            disabled={isExploring ? (exploration?.variation.length ?? 0) === 0 : game.plyCount === 0}
            title={isExploring ? 'Take back one experimental move' : 'Take back'}
          >
            {isExploring ? 'Takeback' : 'Undo'}
          </button>
          <button
            className='btn btn-secondary'
            onClick={() => setConfirmState({ kind: 'resign' })}
            disabled={Boolean(game.result) || isExploring}
          >
            Resign
          </button>
          {botLevel === null && (
            <button
              className='btn btn-secondary btn-wide'
              onClick={() => setConfirmState({ kind: 'draw' })}
              disabled={Boolean(game.result) || isExploring}
            >
              Offer Draw
            </button>
          )}
          <button
            className='btn btn-secondary btn-wide'
            onClick={() => setHistoryOpen((open) => !open)}
          >
            History ({savedGames.length})
          </button>
        </div>
        {historyOpen && (
          <HistoryPanel games={savedGames} onLoad={handleLoadGame} onReviewCoach={handleReviewCoach} />
        )}
      </aside>

      {pendingPromotion && (
        <PromotionDialog
          color={isTrainingActive ? activeTurn : game.turn}
          onSelect={handlePromotionSelect}
          onCancel={() => setPendingPromotion(null)}
        />
      )}
      {confirmState && (
        <ConfirmDialog
          title={confirmCopy[confirmState.kind].title}
          message={confirmCopy[confirmState.kind].message}
          confirmLabel={confirmCopy[confirmState.kind].label}
          danger={confirmCopy[confirmState.kind].danger}
          onConfirm={confirmAction}
          onCancel={() => setConfirmState(null)}
        />
      )}
      {game.result && showResultModal && (
        <GameOverModal
          result={game.result}
          onRematch={handleRematch}
          onClose={() => setShowResultModal(false)}
        />
      )}
      {reportOpen && report && game.result && (
        <CoachReportModal
          report={report}
          whiteName={nameFor('w')}
          blackName={nameFor('b')}
          isBotGame={botLevel !== null}
          exerciseCount={exercises.length}
          onStartTraining={exercises.length > 0 ? () => startExercise(0) : undefined}
          onReview={() => {
            setReportOpen(false);
            setShowResultModal(false);
            game.goToPly(0);
          }}
          onClose={() => setReportOpen(false)}
        />
      )}
    </main>
  );
}
