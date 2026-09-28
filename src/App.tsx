import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';
import type { Color, PieceSymbol, Square } from 'chess.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TIME_CONTROLS, useChessGame, type GameResult } from './useChessGame';
import { PlayerBar } from './components/PlayerBar';
import { MoveList } from './components/MoveList';
import { GameOverModal, PromotionDialog } from './components/Modals';
import { ConfirmDialog } from './components/ConfirmDialog';
import { SettingsPanel } from './components/SettingsPanel';
import { HistoryPanel, type SavedGame } from './components/HistoryPanel';
import { CoachReportModal } from './components/CoachReportModal';
import { CoachPanel } from './components/CoachPanel';
import { analyzeGame, type GameReport } from './coach/analysis';
import { THEMES, loadSettings, saveSettings, type Settings } from './settings';
import { playSound } from './sounds';

const FILES = 'abcdefgh';
const HISTORY_KEY = 'chess.history.v1';

const BOTS = [
  { name: 'Pip', rating: 250 },
  { name: 'Sprout', rating: 500 },
  { name: 'Rocky', rating: 800 },
  { name: 'Blitz', rating: 1100 },
  { name: 'Vega', rating: 1400 },
  { name: 'Onyx', rating: 1700 },
  { name: 'Raptor', rating: 2000 },
  { name: 'Maximus', rating: 2200 },
];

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
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as SavedGame[];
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

export default function App() {
  const game = useChessGame();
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
  const [opponent, setOpponent] = useState<Opponent>('human');
  const [report, setReport] = useState<GameReport | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [reportOpen, setReportOpen] = useState(false);

  const cancelAnalysisRef = useRef({ value: false });
  const analyzedPgnRef = useRef<string | null>(null);

  // Coach: analyze the game automatically once it ends.
  useEffect(() => {
    if (!game.result) return;
    const pgn = game.getPgn();
    if (!pgn || analyzedPgnRef.current === pgn) return;
    analyzedPgnRef.current = pgn;
    cancelAnalysisRef.current.value = false;
    setReport(null);
    setReportOpen(false);
    const cancelled = cancelAnalysisRef.current;
    analyzeGame(
      game.positions,
      game.sanHistory,
      (done, total) => setAnalysisProgress({ done, total }),
      cancelled,
    )
      .then((r) => {
        if (cancelled.value) return;
        setReport(r);
        setAnalysisProgress(null);
        if (r && !game.isReviewing) {
          setShowResultModal(false);
          setReportOpen(true);
        }
      })
      .catch(() => setAnalysisProgress(null));
  }, [game.result, game.getPgn, game.positions, game.sanHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset coach state whenever a fresh game starts.
  useEffect(() => {
    if (!game.result && game.plyCount === 0) {
      cancelAnalysisRef.current.value = true;
      analyzedPgnRef.current = null;
      setReport(null);
      setAnalysisProgress(null);
      setReportOpen(false);
    }
  }, [game.result, game.plyCount]);

  const botLevel = typeof opponent === 'number' ? opponent : null;
  const botName = botLevel !== null ? BOTS[botLevel - 1].name : null;
  const botThinking = botLevel !== null && game.turn === 'b' && !game.result && !game.isReviewing;

  useEffect(() => saveSettings(settings), [settings]);

  useEffect(() => {
    if (game.result) setShowResultModal(true);
  }, [game.result]);

  // Bot engine worker lifecycle
  const workerRef = useRef<Worker | null>(null);
  const pendingFenRef = useRef<string | null>(null);
  useEffect(() => {
    const worker = new Worker(new URL('./engine/chessEngine.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Bot plays black when enabled
  const attemptMoveRef = useRef(game.attemptMove);
  attemptMoveRef.current = game.attemptMove;
  const liveFenRef = useRef(game.fen);
  liveFenRef.current = game.fen;
  useEffect(() => {
    if (botLevel === null || game.result || game.isReviewing) return;
    if (game.turn !== 'b') return;
    const worker = workerRef.current;
    if (!worker) return;
    const requestFen = game.fen;
    pendingFenRef.current = requestFen;
    const started = Date.now();
    const onMessage = (e: MessageEvent) => {
      const data = e.data as {
        fen: string;
        from: string;
        to: string;
        promotion?: string;
      };
      if (data.fen !== requestFen || pendingFenRef.current !== requestFen) return;
      pendingFenRef.current = null;
      const wait = Math.max(0, 500 - (Date.now() - started));
      setTimeout(() => {
        if (liveFenRef.current !== data.fen) return; // position changed meanwhile
        attemptMoveRef.current(
          data.from as Square,
          data.to as Square,
          (data.promotion ?? 'q') as PieceSymbol,
        );
      }, wait);
    };
    worker.addEventListener('message', onMessage);
    worker.postMessage({ mode: 'play', fen: requestFen, level: botLevel });
    return () => worker.removeEventListener('message', onMessage);
  }, [botLevel, game.fen, game.turn, game.result, game.isReviewing]); // eslint-disable-line react-hooks/exhaustive-deps

  const bottomColor: Color = orientation === 'white' ? 'w' : 'b';
  const topColor: Color = bottomColor === 'w' ? 'b' : 'w';
  const nameFor = (color: Color) =>
    botLevel !== null && color === 'b' ? `${BOTS[botLevel - 1].name} (${BOTS[botLevel - 1].rating})` : color === 'w' ? 'White' : 'Black';
  const topName = nameFor(topColor);
  const bottomName = nameFor(bottomColor);

  // The board is only interactive on the human's turn.
  const interactive =
    !game.isReviewing && !game.result && !pendingPromotion && !(botLevel !== null && game.turn === 'b');
  const theme = THEMES[settings.theme];

  const checkSquare = useMemo(() => {
    let checked: Chess;
    try {
      checked = new Chess(game.viewFen);
    } catch {
      return null;
    }
    if (!checked.isCheck()) return null;
    const king = checked.turn() === 'w' ? 'K' : 'k';
    const rows = game.viewFen.split(' ')[0].split('/');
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
  }, [game.viewFen]);

  const legalTargets = useMemo(() => {
    if (!selected || !interactive || !settings.showLegalMoves) {
      return new Map<string, boolean>();
    }
    const map = new Map<string, boolean>();
    for (const move of game.movesFor(selected)) {
      map.set(move.to, Boolean(move.captured));
    }
    return map;
  }, [selected, interactive, settings.showLegalMoves, game.movesFor, game.fen]); // eslint-disable-line react-hooks/exhaustive-deps

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};
    if (game.viewMove) {
      styles[game.viewMove.from] = LAST_MOVE_STYLE;
      styles[game.viewMove.to] = LAST_MOVE_STYLE;
    }
    if (selected) {
      styles[selected] = SELECTED_STYLE;
      for (const [square, isCapture] of legalTargets) {
        styles[square] = isCapture ? CAPTURE_STYLE : DOT_STYLE;
      }
    }
    if (checkSquare) styles[checkSquare] = CHECK_STYLE;
    return styles;
  }, [game.viewMove, selected, legalTargets, checkSquare]);

  // Coach: analysis of the move leading to the viewed position + best-move arrow.
  const viewedPlyAnalysis =
    report && game.isReviewing && game.effectivePly >= 1
      ? report.plies[game.effectivePly - 1] ?? null
      : null;

  const coachArrows = useMemo(() => {
    if (!viewedPlyAnalysis || !viewedPlyAnalysis.bestFrom) return [];
    return [
      {
        startSquare: viewedPlyAnalysis.bestFrom,
        endSquare: viewedPlyAnalysis.bestTo,
        color: 'rgba(38, 194, 163, 0.85)',
      },
    ];
  }, [viewedPlyAnalysis]);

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
      report: report ?? undefined,
    };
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
      return next;
    });
  }, [report, game.result, game.getPgn]);

  // Keyboard navigation
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        game.step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        game.step(1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        game.goToPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        game.goToLive();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [game.step, game.goToPly, game.goToLive]);

  function tryMove(from: Square, to: Square): boolean {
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
    if (selected && legalTargets.has(sq)) {
      tryMove(selected, sq);
      setSelected(null);
      return;
    }
    const pieceColor = piece ? (piece.pieceType[0] as Color) : null;
    if (pieceColor === game.turn) {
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
    if (piece.pieceType[0] !== game.turn) return false;
    return tryMove(sourceSquare as Square, targetSquare as Square);
  }

  function handlePromotionSelect(piece: PieceSymbol) {
    if (pendingPromotion) {
      game.attemptMove(pendingPromotion.from, pendingPromotion.to, piece);
      setSelected(null);
    }
    setPendingPromotion(null);
  }

  function handleUndo() {
    // Vs a bot, undo both the bot's reply and your own move.
    if (botLevel !== null && game.plyCount >= 2) {
      game.undo();
      game.undo();
    } else {
      game.undo();
    }
  }

  function requestNewGame() {
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'newGame' });
    } else {
      game.newGame();
    }
  }

  function switchOpponent(next: Opponent) {
    if (next === opponent) return;
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'opponent', next });
      return;
    }
    setOpponent(next);
    game.newGame();
  }

  function handleRematch() {
    setOrientation((o) => (o === 'white' ? 'black' : 'white'));
    game.newGame();
    setShowResultModal(true);
  }

  function handleTimeControl(minutes: number | null) {
    if (minutes === game.startMinutes && game.plyCount === 0) return;
    if (game.plyCount > 0 && !game.result) {
      setConfirmState({ kind: 'timeControl', minutes });
    } else {
      game.newGame(minutes);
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
      game.loadGame(saved.pgn, resultFromSaved(saved));
      analyzedPgnRef.current = saved.pgn;
      setReport(saved.report ?? null);
      setAnalysisProgress(null);
      setReportOpen(false);
      setSelected(null);
    }
  }

  function confirmAction() {
    if (!confirmState) return;
    if (confirmState.kind === 'resign') game.resign(game.turn);
    else if (confirmState.kind === 'newGame') game.newGame();
    else if (confirmState.kind === 'draw') game.agreeDraw();
    else if (confirmState.kind === 'timeControl') game.newGame(confirmState.minutes);
    else if (confirmState.kind === 'opponent') {
      setOpponent(confirmState.next);
      game.newGame();
    } else if (confirmState.kind === 'loadGame') {
      game.loadGame(confirmState.game.pgn, resultFromSaved(confirmState.game));
      analyzedPgnRef.current = confirmState.game.pgn;
      setReport(confirmState.game.report ?? null);
      setAnalysisProgress(null);
      setReportOpen(false);
      setSelected(null);
    }
    setConfirmState(null);
  }

  const status = game.isReviewing
    ? `Reviewing move ${game.effectivePly} of ${game.plyCount}`
    : game.result
      ? game.result.winner === null
        ? `Draw — ${game.result.reason}`
        : `${game.result.winner === 'w' ? 'White' : 'Black'} wins by ${game.result.reason}`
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
              position: game.viewFen,
              boardOrientation: orientation,
              squareStyles,
              arrows: coachArrows,
              showNotation: settings.showNotation,
              darkSquareStyle: { backgroundColor: theme.dark },
              lightSquareStyle: { backgroundColor: theme.light },
              canDragPiece: ({ piece }) =>
                interactive && piece.pieceType[0] === game.turn,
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
          {game.isReviewing && (
            <button className='review-chip' onClick={game.goToLive}>
              Live
            </button>
          )}
          {game.result && report && (
            <button
              className='review-chip coach-chip'
              onClick={() => setReportOpen(true)}
              title='Coach report'
            >
              🎓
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
          sanHistory={game.sanHistory}
          effectivePly={game.effectivePly}
          onGoToPly={game.goToPly}
          plies={report?.plies}
        />
        {game.isReviewing && report && (
          <CoachPanel
            effectivePly={game.effectivePly}
            plyAnalysis={viewedPlyAnalysis}
            analyzing={analysisProgress !== null}
          />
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
        <div className='controls'>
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
            disabled={game.plyCount === 0}
          >
            Undo
          </button>
          <button
            className='btn btn-secondary'
            onClick={() => setConfirmState({ kind: 'resign' })}
            disabled={Boolean(game.result)}
          >
            Resign
          </button>
          {botLevel === null && (
            <button
              className='btn btn-secondary btn-wide'
              onClick={() => setConfirmState({ kind: 'draw' })}
              disabled={Boolean(game.result)}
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
        {historyOpen && <HistoryPanel games={savedGames} onLoad={handleLoadGame} />}
      </aside>

      {pendingPromotion && (
        <PromotionDialog
          color={game.turn}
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
