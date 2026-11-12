import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clockSnapshot,
  positionHistory,
  type ClockSnapshot,
  type PositionInput,
} from './game/core';

export type GameResult = {
  winner: Color | null;
  reason:
    | 'checkmate'
    | 'resignation'
    | 'timeout'
    | 'agreement'
    | 'stalemate'
    | 'insufficient material'
    | 'threefold repetition'
    | 'fifty-move rule';
} | null;

export type MoveEvent = {
  captured: boolean;
  promotion: boolean;
  check: boolean;
  mate: boolean;
};

export const START_CLOCK_MS = 10 * 60 * 1000;

export const TIME_CONTROLS: (number | null)[] = [1, 2, 3, 5, 10, 30, null];

export const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function evaluateGame(game: Chess): GameResult {
  if (game.isCheckmate()) {
    return { winner: game.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  }
  if (game.isStalemate()) return { winner: null, reason: 'stalemate' };
  if (game.isInsufficientMaterial()) {
    return { winner: null, reason: 'insufficient material' };
  }
  if (game.isThreefoldRepetition()) {
    return { winner: null, reason: 'threefold repetition' };
  }
  if (game.isDraw()) return { winner: null, reason: 'fifty-move rule' };
  return null;
}

function clocksForMinutes(minutes: number | null) {
  const ms = minutes === null ? 0 : minutes * 60 * 1000;
  return { w: ms, b: ms };
}

export function useChessGame() {
  const gameRef = useRef(new Chess());
  const [fen, setFen] = useState(() => gameRef.current.fen());
  const [lastMove, setLastMove] = useState<{ from: Square; to: Square } | null>(null);
  const [manualResult, setManualResult] = useState<GameResult>(null);
  const [clocks, setClocks] = useState(() => clocksForMinutes(10));
  const [startMinutes, setStartMinutes] = useState<number | null>(10);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [lastMoveEvent, setLastMoveEvent] = useState<MoveEvent | null>(null);

  const game = gameRef.current;
  const turn = game.turn();
  const inCheck = game.isCheck();
  const plyCount = game.history().length;
  const rulesResult = useMemo(() => evaluateGame(game), [fen]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = manualResult ?? rulesResult;

  const clocksRef = useRef(clocks);
  clocksRef.current = clocks;

  // Clocks run for the side to move once the first move has been played.
  useEffect(() => {
    if (result || plyCount === 0 || startMinutes === null) return;
    const id = setInterval(() => {
      const remaining = Math.max(0, clocksRef.current[turn] - 100);
      const next = { ...clocksRef.current, [turn]: remaining };
      clocksRef.current = next;
      setClocks(next);
      if (remaining === 0) {
        setManualResult({ winner: turn === 'w' ? 'b' : 'w', reason: 'timeout' });
      }
    }, 100);
    return () => clearInterval(id);
  }, [turn, result, plyCount, startMinutes]);

  const movesVerbose = useMemo(() => game.history({ verbose: true }), [fen]); // eslint-disable-line react-hooks/exhaustive-deps
  const sanHistory = useMemo(() => movesVerbose.map((m) => m.san), [movesVerbose]);

  /**
   * Reconstructable position history for the CURRENT live position. This is the
   * future engine protocol input: `baseFen` is the authoritative start
   * position (start FEN, or a loaded PGN's SetUp/FEN header) and `moves` are
   * UCI from/to/promotion — never SAN. Replaying them reproduces the live FEN
   * plus its full repetition history, which a bare FEN cannot carry.
   */
  const history: PositionInput = useMemo(
    () => positionHistory(gameRef.current),
    [fen], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /**
   * Dispatch-ready clock read for a future engine adapter. `timed:false` with
   * nulls for unlimited games so callers never special-case the clock. The
   * algorithm and persistence are unchanged — this only exposes the values.
   */
  const clock: ClockSnapshot = useMemo(
    () => clockSnapshot(clocks, startMinutes),
    [clocks, startMinutes],
  );

  /**
   * FEN after each ply, indexed [0..plyCount]. Built from each move's own
   * `before`/`after` FENs so it is correct for ANY base position — including a
   * PGN loaded from a SetUp/FEN header — not just the standard start. (The old
   * implementation replayed from `new Chess()`, which silently produced wrong
   * positions for PGNs that began from a custom FEN.)
   */
  const positions = useMemo(() => {
    const list = movesVerbose.length > 0 ? [movesVerbose[0].before] : [new Chess().fen()];
    for (const move of movesVerbose) list.push(move.after);
    return list;
  }, [movesVerbose]);

  /** Mover color per ply: 'w' on even plies, 'b' on odd. Drives color-aware undo. */
  const moveColors = useMemo(() => movesVerbose.map((m) => m.color), [movesVerbose]);

  const effectivePly = viewPly ?? plyCount;
  const isReviewing = viewPly !== null;
  const viewFen = positions[Math.min(effectivePly, plyCount)];
  const viewMove: Move | null = effectivePly > 0 ? movesVerbose[effectivePly - 1] : null;

  const goToPly = useCallback(
    (ply: number) => {
      if (ply <= 0) {
        setViewPly(0);
      } else if (ply >= gameRef.current.history().length) {
        setViewPly(null);
      } else {
        setViewPly(ply);
      }
    },
    [],
  );

  const step = useCallback((delta: number) => {
    setViewPly((prev) => {
      const current = prev ?? gameRef.current.history().length;
      const next = current + delta;
      if (next <= 0) return 0;
      if (next >= gameRef.current.history().length) return null;
      return next;
    });
  }, []);

  const goToLive = useCallback(() => setViewPly(null), []);

  const movesFor = useCallback((square: Square) => {
    try {
      return gameRef.current.moves({ square, verbose: true });
    } catch {
      return [];
    }
  }, []);

  const isPromotion = useCallback((from: Square, to: Square) => {
    return gameRef.current
      .moves({ square: from, verbose: true })
      .some((m) => m.to === to && m.promotion);
  }, []);

  const attemptMove = useCallback(
    (from: Square, to: Square, promotion?: PieceSymbol): Move | null => {
      if (manualResult || evaluateGame(gameRef.current)) return null;
      try {
        const move = gameRef.current.move({ from, to, promotion });
        setLastMove({ from: move.from, to: move.to });
        setLastMoveEvent({
          captured: Boolean(move.captured),
          promotion: Boolean(move.promotion),
          check: gameRef.current.isCheck(),
          mate: gameRef.current.isCheckmate(),
        });
        setViewPly(null);
        setFen(gameRef.current.fen());
        return move;
      } catch {
        return null;
      }
    },
    [manualResult],
  );

  const resign = useCallback((color: Color) => {
    setManualResult({ winner: color === 'w' ? 'b' : 'w', reason: 'resignation' });
  }, []);

  const agreeDraw = useCallback(() => {
    setManualResult({ winner: null, reason: 'agreement' });
  }, []);

  const undo = useCallback(() => {
    if (gameRef.current.history().length === 0) return;
    gameRef.current.undo();
    setManualResult((prev) => (prev?.reason === 'timeout' ? prev : null));
    const history = gameRef.current.history({ verbose: true });
    const last = history[history.length - 1];
    setLastMove(last ? { from: last.from, to: last.to } : null);
    setLastMoveEvent(null);
    setViewPly(null);
    setFen(gameRef.current.fen());
  }, []);

  const startMinutesRef = useRef(startMinutes);
  startMinutesRef.current = startMinutes;

  const newGame = useCallback((minutes?: number | null) => {
    gameRef.current = new Chess();
    const base = minutes !== undefined ? minutes : startMinutesRef.current;
    setStartMinutes(base);
    setClocks(clocksForMinutes(base));
    setLastMove(null);
    setManualResult(null);
    setLastMoveEvent(null);
    setViewPly(null);
    setFen(gameRef.current.fen());
  }, []);

  const loadGame = useCallback((pgn: string, savedResult?: GameResult) => {
    const loaded = new Chess();
    loaded.loadPgn(pgn);
    gameRef.current = loaded;
    const history = loaded.history({ verbose: true });
    const last = history[history.length - 1];
    setLastMove(last ? { from: last.from, to: last.to } : null);
    setManualResult(savedResult ?? evaluateGame(loaded));
    setLastMoveEvent(null);
    setViewPly(0);
    setFen(loaded.fen());
  }, []);

  const getPgn = useCallback(() => gameRef.current.pgn(), []);

  /**
   * Position history truncated at `ply` — for review/exploration, where the
   * engine must see the line up to (not past) the viewed ply. `ply` is clamped
   * to [0, plyCount]. The base FEN is always the game's true base.
   */
  const positionHistoryForPly = useCallback(
    (ply: number): PositionInput => {
      const hist = gameRef.current.history({ verbose: true });
      const baseFen = hist.length > 0 ? hist[0].before : gameRef.current.fen();
      const clamped = Math.max(0, Math.min(ply, hist.length));
      const moves = hist.slice(0, clamped).map((m) => ({
        from: m.from,
        to: m.to,
        ...(m.promotion ? { promotion: m.promotion } : {}),
      }));
      return { baseFen, moves };
    },
    [],
  );


  const captured = useMemo(() => {
    const byWhite: PieceSymbol[] = [];
    const byBlack: PieceSymbol[] = [];
    for (const move of movesVerbose) {
      if (move.captured) {
        (move.color === 'w' ? byWhite : byBlack).push(move.captured);
      }
    }
    return { byWhite, byBlack };
  }, [movesVerbose]);

  const materialDiff = useMemo(() => {
    const sum = (pieces: PieceSymbol[]) =>
      pieces.reduce((acc, p) => acc + PIECE_VALUES[p], 0);
    return sum(captured.byWhite) - sum(captured.byBlack);
  }, [captured]);

  return {
    fen,
    turn,
    inCheck,
    plyCount,
    result,
    lastMove,
    clocks,
    startMinutes,
    captured,
    materialDiff,
    sanHistory,
    positions,
    history,
    clock,
    moveColors,
    positionHistoryForPly,
    effectivePly,
    isReviewing,
    viewFen,
    viewMove,
    lastMoveEvent,
    movesFor,
    isPromotion,
    attemptMove,
    goToPly,
    step,
    goToLive,
    resign,
    agreeDraw,
    undo,
    newGame,
    loadGame,
    getPgn,
  };
}
