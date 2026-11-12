import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  TranspositionTable,
  TT_EXACT,
  TT_LOWER,
  TT_UPPER,
  normalizeForStore,
  denormalizeForRetrieve,
  negamax,
  createContext,
  evaluate,
  quiesce,
  MATE_SCORE,
  MAX_QUIESCENCE_PLY,
  MODIFIED_CONFIG,
  MoveOrderingTables,
  PIECE_VALUES,
  analyzePosition,
  playSearch,
  searchFixedDepth,
  type SearchStats,
} from './search';

describe('evaluation model', () => {
  it('remains finite and flips with the side to move', () => {
    const whiteToMove = new Chess('r3k2r/ppp2ppp/2n5/3pp3/8/2N2N2/PPPPPPPP/R1BQKB1R w KQkq - 0 1');
    const blackToMove = new Chess('r3k2r/ppp2ppp/2n5/3pp3/8/2N2N2/PPPPPPPP/R1BQKB1R b KQkq - 0 1');
    const whiteScore = evaluate(whiteToMove);
    const blackScore = evaluate(blackToMove);

    expect(Number.isFinite(whiteScore)).toBe(true);
    expect(Number.isFinite(blackScore)).toBe(true);
    expect(whiteScore).toBe(-blackScore);
  });

  it('rewards a passed pawn and bishop pair structure', () => {
    const passedPawn = new Chess('7k/8/8/8/4P3/8/8/K7 w - - 0 1');
    const blockedPawn = new Chess('7k/8/8/4p3/4P3/8/8/K7 w - - 0 1');
    const bishopPair = new Chess('7k/8/8/8/8/8/2BB4/K7 w - - 0 1');
    const singleBishop = new Chess('7k/8/8/8/8/8/2B5/K7 w - - 0 1');

    expect(evaluate(passedPawn)).toBeGreaterThan(evaluate(blockedPawn));
    expect(evaluate(bishopPair) - evaluate(singleBishop)).toBeGreaterThan(PIECE_VALUES.b);
  });

  it('rewards king support behind a passed pawn', () => {
    const supported = new Chess('7k/8/8/8/4P3/4K3/8/8 w - - 0 1');
    const distant = new Chess('7k/8/8/8/4P3/8/8/K7 w - - 0 1');
    expect(evaluate(supported)).toBeGreaterThan(evaluate(distant));
  });
});

describe('selective pruning', () => {
  it('records null-move cutoffs without mutating the position', () => {
    const game = new Chess('7k/8/8/8/8/8/4Q3/K7 w - - 0 1');
    const before = game.fen();
    const stats: SearchStats = { nodes: 0 };
    const context = createContext({
      stats,
      ordering: 'mvv-lva',
      orderingTables: new MoveOrderingTables(),
    });

    negamax(game, 3, -100000, 0, 1, context);

    expect(stats.nullMoveCutoffs).toBeGreaterThan(0);
    expect(game.fen()).toBe(before);
  });

  it('reduces late quiet moves and keeps the root position intact', () => {
    const game = new Chess();
    const before = game.fen();
    const stats: SearchStats = { nodes: 0 };
    const context = createContext({
      stats,
      ordering: 'mvv-lva',
      orderingTables: new MoveOrderingTables(),
    });

    negamax(game, 3, -Infinity, Infinity, 0, context);

    expect(stats.reducedMoves).toBeGreaterThan(0);
    expect(game.fen()).toBe(before);
  });
});

describe('TranspositionTable', () => {
  it('stores and retrieves entries by full FEN key', () => {
    const tt = new TranspositionTable();
    const game = new Chess();
    const key = TranspositionTable.keyFor(game);
    tt.set({ key, depth: 2, score: 42, flag: TT_EXACT, bestFrom: 'e2', bestTo: 'e4' });
    expect(tt.get(key)?.score).toBe(42);
  });

  it('keeps the deeper entry on replacement and evicts oldest when full', () => {
    const tt = new TranspositionTable(2);
    tt.set({ key: 'a', depth: 3, score: 1, flag: TT_EXACT, bestFrom: 'a', bestTo: 'b' });
    tt.set({ key: 'b', depth: 1, score: 2, flag: TT_EXACT, bestFrom: 'c', bestTo: 'd' });
    tt.set({ key: 'a', depth: 1, score: 99, flag: TT_EXACT, bestFrom: 'a', bestTo: 'b' });
    expect(tt.get('a')?.score).toBe(1);
    tt.set({ key: 'c', depth: 1, score: 3, flag: TT_EXACT, bestFrom: 'e', bestTo: 'f' });
    expect(tt.size).toBe(2);
    expect(tt.get('a')).toBeUndefined();
  });

  it('distinguishes castling, en-passant and side-to-move state', () => {
    const a = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const b = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1');
    expect(TranspositionTable.keyFor(a)).not.toBe(TranspositionTable.keyFor(b));
    const c = new Chess();
    const d = new Chess('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(TranspositionTable.keyFor(c)).not.toBe(TranspositionTable.keyFor(d));
    const e = new Chess('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 1');
    const f = new Chess('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1');
    expect(TranspositionTable.keyFor(e)).not.toBe(TranspositionTable.keyFor(f));
  });

  it('keeps identical positions with different repetition histories in separate entries', () => {
    const repeated = new Chess();
    for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) {
      repeated.move(san);
    }
    const fresh = new Chess(repeated.fen());
    expect(repeated.fen()).toBe(fresh.fen());
    expect(repeated.isThreefoldRepetition()).toBe(true);
    expect(fresh.isThreefoldRepetition()).toBe(false);
    const repeatedKey = TranspositionTable.keyFor(repeated);
    const freshKey = TranspositionTable.keyFor(fresh);
    expect(repeatedKey).not.toBe(freshKey);

    const tt = new TranspositionTable();
    tt.set({ key: freshKey, depth: 5, score: 1234, flag: TT_EXACT, bestFrom: 'e2', bestTo: 'e4' });
    expect(negamax(repeated, 2, -Infinity, Infinity, 0, createContext({ tt }))).toBe(0);
    expect(negamax(fresh, 2, -Infinity, Infinity, 0, createContext({ tt }))).toBe(1234);
  });

  it('normalizes mate scores across plies without touching quiet scores', () => {
    const stored = normalizeForStore(99000 - 30, 3);
    expect(denormalizeForRetrieve(stored, 3)).toBe(99000 - 30);
    expect(denormalizeForRetrieve(stored, 5)).toBe(99000 - 30 - 20);
    const storedLoss = normalizeForStore(-99000 + 30, 3);
    expect(denormalizeForRetrieve(storedLoss, 3)).toBe(-99000 + 30);
    expect(normalizeForStore(120, 4)).toBe(120);
    expect(denormalizeForRetrieve(120, 7)).toBe(120);
  });
});

describe('bound handling', () => {
  it('uses exact always, lower on beta-cutoff, upper on alpha-fail', () => {
    const game = new Chess();
    const key = TranspositionTable.keyFor(game);
    const ttExact = new TranspositionTable();
    ttExact.set({ key, depth: 5, score: 100, flag: TT_EXACT, bestFrom: 'e2', bestTo: 'e4' });
    expect(negamax(game, 2, -50, 50, 0, createContext({ tt: ttExact }))).toBe(100);
    const ttLower = new TranspositionTable();
    ttLower.set({ key, depth: 5, score: 10, flag: TT_LOWER, bestFrom: 'e2', bestTo: 'e4' });
    const noCut = negamax(new Chess(), 2, 0, 1000, 0, createContext({ tt: ttLower }));
    expect(Number.isFinite(noCut)).toBe(true);
    expect(noCut).not.toBe(10);
    const ttUpper = new TranspositionTable();
    ttUpper.set({ key, depth: 5, score: 900, flag: TT_UPPER, bestFrom: 'e2', bestTo: 'e4' });
    const noCut2 = negamax(new Chess(), 2, -1000, 50, 0, createContext({ tt: ttUpper }));
    expect(Number.isFinite(noCut2)).toBe(true);
  });
});


describe('hash move validation', () => {
  it('rejects illegal hash moves instead of crashing', async () => {
    const { findHashMove } = await import('./search');
    const moves = new Chess().moves({ verbose: true });
    expect(findHashMove(moves, { from: 'e7', to: 'e5' })).toBeNull();
    expect(findHashMove(moves, null)).toBeNull();
    expect(findHashMove(moves, { from: 'e2', to: 'e4' })?.from).toBe('e2');
  });

  it('ranks captures MVV-LVA style and puts the hash move first', async () => {
    const { moveOrderScoreMvvLva, moveOrderScoreLegacy, orderMoves } = await import('./search');
    expect(moveOrderScoreMvvLva({ captured: 'q', piece: 'n' })).toBeGreaterThan(
      moveOrderScoreMvvLva({ captured: 'p', piece: 'n' }),
    );
    expect(moveOrderScoreLegacy({ captured: 'q' })).toBeGreaterThan(moveOrderScoreLegacy({ captured: 'p' }));
    const game = new Chess('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1');
    const moves = game.moves({ verbose: true });
    const ordered = orderMoves(moves, { from: 'f3', to: 'e5' }, 'mvv-lva');
    expect(ordered[0].from).toBe('f3');
    expect(ordered[0].to).toBe('e5');
    expect(ordered.length).toBe(moves.length);
  });

  it('learns quiet cutoffs without outranking a transposition move', async () => {
    const { MoveOrderingTables, orderMoves } = await import('./search');
    const game = new Chess();
    const moves = game.moves({ verbose: true });
    const tables = new MoveOrderingTables();
    const killer = moves.find((move) => move.from === 'd2' && move.to === 'd4')!;
    tables.recordCutoff(killer, 0, 4);

    const learned = orderMoves(moves, null, 'mvv-lva', { ply: 0, tables });
    expect(learned[0].from).toBe('d2');
    expect(learned[0].to).toBe('d4');

    const withHash = orderMoves(moves, { from: 'e2', to: 'e4' }, 'mvv-lva', { ply: 0, tables });
    expect(withHash[0].from).toBe('e2');
    expect(withHash[0].to).toBe('e4');
  });
});

describe('search correctness', () => {
  it('finds mate-in-1 under both configs', async () => {
    const { analyzePosition, BASELINE_CONFIG, MODIFIED_CONFIG, MATE_THRESHOLD } = await import('./search');
    // White to move, Qxf7# (Scholar's-mate pattern).
    const mateIn1 = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1';
    for (const config of [BASELINE_CONFIG, MODIFIED_CONFIG]) {
      const res = analyzePosition(mateIn1, 400, config);
      expect(res.best).not.toBeNull();
      const probe = new Chess(mateIn1);
      probe.move({ from: res.best!.from, to: res.best!.to });
      expect(probe.isCheckmate()).toBe(true);
      expect(res.moves[0].score).toBeGreaterThan(MATE_THRESHOLD);
    }
  }, 30000);

  it('agrees on best move for quiet positions', async () => {
    const { analyzePosition, BASELINE_CONFIG, MODIFIED_CONFIG } = await import('./search');
    const positions = [
      new Chess('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1').fen(),
    ];
    for (const fen of positions) {
      const a = analyzePosition(fen, 400, BASELINE_CONFIG);
      const b = analyzePosition(fen, 400, MODIFIED_CONFIG);
      expect(a.best).toEqual(b.best);
      expect(a.moves[0]?.score).toBe(b.moves[0]?.score);
    }
  }, 30000);

  it('handles terminal positions and level-8 legality', async () => {
    const { analyzePosition, playSearch, MODIFIED_CONFIG, BASELINE_CONFIG } = await import('./search');
    expect(analyzePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 400, MODIFIED_CONFIG).best).toBeNull();
    expect(analyzePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 400, BASELINE_CONFIG).best).toBeNull();
    const res = playSearch(new Chess().fen(), 8, MODIFIED_CONFIG);
    expect(res).not.toBeNull();
    const legal = new Chess().moves({ verbose: true });
    expect(legal.some((m) => m.from === res!.from && m.to === res!.to)).toBe(true);
  });
});

describe('search deadlines and completed iterations', () => {
  const tacticalFen = 'q3k3/8/8/8/8/8/8/R3K3 w - - 0 1';

  it('applies the same hard deadline to analysis search', () => {
    let tick = 0;
    const result = analyzePosition(tacticalFen, 25, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 25,
    });

    expect(result.best).toBeNull();
    expect(result.moves).toEqual([]);
    expect(result.stats.depthReached).toBe(0);
    expect(result.stats.elapsedMs).toBeGreaterThanOrEqual(25);
  });

  it('returns only a fully completed analysis iteration', () => {
    let tick = 0;
    const result = analyzePosition(tacticalFen, 200, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 200,
    });

    expect(result.best).not.toBeNull();
    expect(result.moves.length).toBeGreaterThan(0);
    expect(result.stats.depthReached).toBeGreaterThan(0);
    expect(result.stats.depthReached).toBeLessThanOrEqual(3);
    expect(result.moves[0]?.from).toBe(result.best?.from);
    expect(result.moves[0]?.to).toBe(result.best?.to);
  });

  it('aborts recursive search at an injected monotonic deadline', () => {
    let tick = 0;
    const result = playSearch(tacticalFen, 8, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 25,
    });

    expect(result).not.toBeNull();
    expect(tick).toBeGreaterThanOrEqual(25);
    expect(result!.stats.nodes).toBeGreaterThan(0);
    expect(result!.depthReached).toBe(0);
    expect(result!.iterationCompleted).toBe(false);
  });

  it('does not accept an iteration interrupted before its first completion', () => {
    let tick = 0;
    const legalMoves = new Chess(tacticalFen).moves({ verbose: true });
    const result = playSearch(tacticalFen, 8, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 25,
    });

    expect(result).not.toBeNull();
    expect(result!.depthReached).toBe(0);
    expect(result!.iterationCompleted).toBe(false);
    expect(result!.from).toBe(legalMoves[0].from);
    expect(result!.to).toBe(legalMoves[0].to);
  });

  it('preserves the best move from a completed iteration when a later one aborts', () => {
    let tick = 0;
    const result = playSearch(tacticalFen, 8, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 100,
    });
    const depthOne = searchFixedDepth(tacticalFen, 1, MODIFIED_CONFIG);

    expect(result).not.toBeNull();
    expect(result!.depthReached).toBe(1);
    expect(result!.iterationCompleted).toBe(true);
    expect(result!.from).toBe(depthOne.best?.from);
    expect(result!.to).toBe(depthOne.best?.to);
  });

  it('returns a legal deterministic fallback when no iteration completes', () => {
    let tick = 0;
    const game = new Chess(tacticalFen);
    const expected = game.moves({ verbose: true })[0];
    const result = playSearch(tacticalFen, 8, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 5,
    });

    expect(result).not.toBeNull();
    expect(result!.iterationCompleted).toBe(false);
    expect(result!.depthReached).toBe(0);
    expect(game.moves({ verbose: true }).some((move) =>
      move.from === result!.from && move.to === result!.to && move.promotion === result!.promotion,
    )).toBe(true);
    expect(result!.from).toBe(expected.from);
    expect(result!.to).toBe(expected.to);
  });

  it('restores the original game after recursive cancellation', () => {
    const game = new Chess();
    for (const san of ['e4', 'e5', 'Nf3']) game.move(san);
    const beforeFen = game.fen();
    const beforeHistory = game.history();
    let checks = 0;

    const result = playSearch(game, 8, MODIFIED_CONFIG, {
      shouldAbort: () => ++checks >= 5,
    });

    expect(result).not.toBeNull();
    expect(result!.depthReached).toBe(0);
    expect(game.fen()).toBe(beforeFen);
    expect(game.history()).toEqual(beforeHistory);
  });
});

describe('quiescence check handling', () => {
  it('searches every quiet check evasion without using stand pat', () => {
    const game = new Chess('k3r3/8/8/8/8/8/8/4K3 w - - 0 1');
    const moves = game.moves({ verbose: true });
    expect(game.isCheck()).toBe(true);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((move) => !move.captured)).toBe(true);

    const context = createContext({ quiescenceDepth: 0 });
    const result = quiesce(game, -Infinity, Infinity, 0, context, moves);
    expect(context.stats.nodes).toBe(1 + moves.length);

    let expected = -Infinity;
    for (const move of moves) {
      game.move(move);
      const replies = game.moves({ verbose: true });
      const score =
        replies.length === 0
          ? game.isCheck()
            ? MATE_SCORE - 10
            : 0
          : game.isDraw()
            ? 0
            : -evaluate(game);
      game.undo();
      expected = Math.max(expected, score);
    }
    expect(result).toBe(expected);
    expect(result).not.toBe(evaluate(game));
  });

  it('searches a capture that evades check', () => {
    const game = new Chess('k7/8/8/8/4K3/8/5n2/5R2 w - - 0 1');
    const moves = game.moves({ verbose: true });
    expect(game.isCheck()).toBe(true);
    expect(moves.some((move) => move.from === 'f1' && move.to === 'f2' && move.captured === 'n')).toBe(true);

    const context = createContext({ quiescenceDepth: 0 });
    quiesce(game, -Infinity, Infinity, 0, context, moves);
    expect(context.stats.nodes).toBe(1 + moves.length);
  });

  it('returns a mate score for checkmate at the quiescence frontier', () => {
    const game = new Chess('7k/6Q1/5K2/8/8/8/8/8 b - - 0 1');
    const context = createContext({ quiescenceDepth: 0 });
    expect(game.isCheckmate()).toBe(true);
    expect(quiesce(game, -Infinity, Infinity, 0, context)).toBe(-MATE_SCORE);
    expect(context.stats.nodes).toBe(1);
  });

  it('returns a draw score for stalemate at the quiescence frontier', () => {
    const game = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    const context = createContext({ quiescenceDepth: 0 });
    expect(game.isStalemate()).toBe(true);
    expect(quiesce(game, -Infinity, Infinity, 0, context)).toBe(0);
  });

  it('bounds prolonged counterchecks while still searching legal evasions', () => {
    const game = new Chess('4r2k/8/6Q1/8/8/8/8/4K3 w - - 0 1');
    expect(game.isCheck()).toBe(true);
    const evasions = game.moves({ verbose: true });
    let hasCountercheck = false;
    for (const move of evasions) {
      game.move(move);
      hasCountercheck ||= game.isCheck();
      game.undo();
    }
    expect(hasCountercheck).toBe(true);

    const originalFen = game.fen();
    const context = createContext({ quiescenceDepth: 0 });
    const result = quiesce(game, -Infinity, Infinity, 0, context, undefined, 0, MAX_QUIESCENCE_PLY - 1);

    expect(Number.isFinite(result)).toBe(true);
    expect(context.stats.maxQuiescencePly).toBe(MAX_QUIESCENCE_PLY);
    expect(game.fen()).toBe(originalFen);
  });

  it('searches captures and quiet promotions outside check', () => {
    const capture = new Chess('7k/8/8/4q3/8/8/8/4R2K w - - 0 1');
    const captureContext = createContext({ quiescenceDepth: 1 });
    expect(quiesce(capture, -Infinity, Infinity, 1, captureContext)).toBeGreaterThan(evaluate(capture));
    expect(captureContext.stats.nodes).toBeGreaterThan(1);

    const promotion = new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1');
    const promotionContext = createContext({ quiescenceDepth: 1 });
    expect(quiesce(promotion, -Infinity, Infinity, 1, promotionContext)).toBeGreaterThan(evaluate(promotion));
    expect(promotionContext.stats.nodes).toBeGreaterThan(1);
  });

  it('searches forcing quiet checks outside check', () => {
    const game = new Chess('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
    const moves = game.moves({ verbose: true });
    expect(game.isCheck()).toBe(false);
    expect(moves.some((move) => move.san.endsWith('+'))).toBe(true);
    expect(moves.every((move) => !move.captured)).toBe(true);

    const originalFen = game.fen();
    const context = createContext({ quiescenceDepth: 1 });
    quiesce(game, -Infinity, Infinity, 1, context, moves);

    expect(context.stats.nodes).toBeGreaterThan(1);
    expect(game.fen()).toBe(originalFen);
  });
});

describe('Maximus protection', () => {
  it('level 8 stays depth 4, zero noise, zero blunder, 1800ms', async () => {
    const { LEVELS, THINK_BUDGET_MS, QUIESCENCE_DEPTH } = await import('./search');
    expect(LEVELS.length).toBe(8);
    expect(LEVELS[7]).toEqual([4, 0, 0]);
    expect(THINK_BUDGET_MS).toBe(1800);
    expect(QUIESCENCE_DEPTH).toBe(1);
  });

  it('uses the tuned ceiling deterministically on a forced mate', async () => {
    let tick = 0;
    const mateInOne = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1';
    const result = playSearch(mateInOne, 8, MODIFIED_CONFIG, {
      now: () => tick++,
      deadlineMs: 10000,
    });

    expect(result).not.toBeNull();
    expect(result!.depthReached).toBe(4);
    expect(result!.iterationCompleted).toBe(true);
    expect(result!.from).toBe('f3');
    expect(result!.to).toBe('f7');
  });
});
