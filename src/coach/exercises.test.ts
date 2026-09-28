import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  selectExercises,
  evaluateAttempt,
  scoreOfMove,
  neighbourExerciseIndex,
  EVAL_TOLERANCE_CP,
  MAX_ATTEMPTS,
  type CoachingExercise,
} from './exercises';
import { gradeCounts } from './grades';
import type { GameReport, PlyAnalysis } from './analysis';

describe('selectExercises', () => {
  const dummyReport: GameReport = {
    accuracy: { w: 85, b: 70 },
    counts: {
      w: { brilliant: 0, best: 4, good: 2, inaccuracy: 1, mistake: 1, blunder: 1 },
      b: { brilliant: 0, best: 3, good: 3, inaccuracy: 2, mistake: 1, blunder: 1 },
    },
    opening: 'Italian Game',
    plies: [
      {
        grade: 'best',
        cpl: 0,
        bestCp: 25,
        playedCp: 25,
        playedSan: 'e4',
        bestSan: 'e4',
        bestFrom: 'e2',
        bestTo: 'e4',
        comment: 'Top choice',
        isMoverWhite: true,
      },
      {
        grade: 'good',
        cpl: 20,
        bestCp: -20,
        playedCp: -40,
        playedSan: 'e5',
        bestSan: 'e5',
        bestFrom: 'e7',
        bestTo: 'e5',
        comment: 'Solid',
        isMoverWhite: false,
      },
      {
        grade: 'inaccuracy',
        cpl: 60,
        bestCp: 40,
        playedCp: -20,
        playedSan: 'Bc4',
        bestSan: 'Nf3',
        bestFrom: 'g1',
        bestTo: 'f3',
        comment: 'Small slip',
        isMoverWhite: true,
      },
      {
        grade: 'blunder',
        cpl: 350,
        bestCp: 10,
        playedCp: -340,
        playedSan: 'f6',
        bestSan: 'Nf6',
        bestFrom: 'g8',
        bestTo: 'f6',
        comment: 'Blunder',
        isMoverWhite: false,
      },
      {
        grade: 'mistake',
        cpl: 180,
        bestCp: 350,
        playedCp: 170,
        playedSan: 'd3',
        bestSan: 'Qh5+',
        bestFrom: 'd1',
        bestTo: 'h5',
        comment: 'Missed great tactical move',
        isMoverWhite: true,
      },
      {
        grade: 'mistake',
        cpl: 80, // minor mistake (< 150) -> should not be candidate
        bestCp: -150,
        playedCp: -230,
        playedSan: 'g6',
        bestSan: 'Qe7',
        bestFrom: 'd8',
        bestTo: 'e7',
        comment: 'Minor mistake',
        isMoverWhite: false,
      },
    ],
  };

  const startFen = new Chess().fen();
  const c1 = new Chess();
  c1.move('e4');
  const fen1 = c1.fen();
  c1.move('e5');
  const fen2 = c1.fen();
  c1.move('Bc4');
  const fen3 = c1.fen();
  c1.move('f6');
  const fen4 = c1.fen();
  c1.move('d3');
  const fen5 = c1.fen();

  const positions = [startFen, fen1, fen2, fen3, fen4, fen5];

  it('selects only blunders and major mistakes, excluding good moves and inaccuracies', () => {
    const exercises = selectExercises(dummyReport, positions);
    // Ply 4 (Black blunder f6) and Ply 5 (White major mistake d3)
    expect(exercises.length).toBe(2);
    expect(exercises[0].ply).toBe(4);
    expect(exercises[0].originalSan).toBe('f6');
    expect(exercises[0].turn).toBe('b');
    expect(exercises[0].fenBefore).toBe(fen3);

    expect(exercises[1].ply).toBe(5);
    expect(exercises[1].originalSan).toBe('d3');
    expect(exercises[1].turn).toBe('w');
    expect(exercises[1].fenBefore).toBe(fen4);
  });

  it('filters by human color in bot games', () => {
    // When playing as white against bot, only white's mistakes should be practiced
    const whiteExercises = selectExercises(dummyReport, positions, 'w', true);
    expect(whiteExercises.length).toBe(1);
    expect(whiteExercises[0].ply).toBe(5);
    expect(whiteExercises[0].turn).toBe('w');
  });

  it('verifies position-before-move reconstruction turn matches mover turn', () => {
    const exercises = selectExercises(dummyReport, positions);
    for (const ex of exercises) {
      const g = new Chess(ex.fenBefore);
      expect(g.turn()).toBe(ex.turn);
    }
  });
});

describe('position reconstruction from a real game', () => {
  it('restores the exact position before the analysed move, with the same side to move', () => {
    // 1. f3 e5 2. g4 Qh4# — 2. g4 (ply 3) is the classic blunder.
    const game = new Chess();
    const sans = ['f3', 'e5', 'g4', 'Qh4#'];
    const positions = [game.fen()];
    for (const san of sans) {
      game.move(san);
      positions.push(game.fen());
    }

    const fenBeforeBlunder = positions[2];
    const alternative = new Chess(fenBeforeBlunder).moves()[0];

    const ply = (over: Partial<PlyAnalysis>): PlyAnalysis => ({
      grade: 'best',
      cpl: 0,
      bestCp: 20,
      playedCp: 20,
      playedSan: 'e4',
      bestSan: 'e4',
      bestFrom: 'e2',
      bestTo: 'e4',
      comment: '',
      isMoverWhite: true,
      ...over,
    });

    const plies: PlyAnalysis[] = [
      ply({ grade: 'inaccuracy', cpl: 60, playedSan: 'f3', bestSan: 'e4', bestCp: 20, playedCp: -40 }),
      ply({ playedSan: 'e5', bestSan: 'e5', bestCp: 15, playedCp: 15, isMoverWhite: false }),
      ply({
        grade: 'blunder',
        cpl: 950,
        playedSan: 'g4',
        bestSan: alternative,
        bestCp: 30,
        playedCp: -920,
      }),
      ply({
        playedSan: 'Qh4#',
        bestSan: 'Qh4#',
        bestCp: 99000,
        playedCp: 99000,
        isMoverWhite: false,
      }),
    ];

    const report: GameReport = {
      plies,
      accuracy: { w: 55, b: 92 },
      counts: {
        w: gradeCounts(plies.filter((p) => p.isMoverWhite).map((p) => p.grade)),
        b: gradeCounts(plies.filter((p) => !p.isMoverWhite).map((p) => p.grade)),
      },
      opening: null,
    };

    const exercises = selectExercises(report, positions);
    expect(exercises).toHaveLength(1);

    const ex = exercises[0];
    expect(ex.ply).toBe(3);
    expect(ex.fenBefore).toBe(fenBeforeBlunder);

    const board = new Chess(ex.fenBefore);
    // Same side to move as the side that made the analysed move.
    expect(board.turn()).toBe('w');
    expect(board.turn()).toBe(ex.turn);

    const legalSan = board.moves();
    // The historical move and the engine's recommendation are both playable
    // from the restored position, so the exercise is genuinely answerable.
    expect(legalSan).toContain(ex.originalSan);
    expect(legalSan).toContain(ex.bestSan);
  });
});

describe('neighbourExerciseIndex (exercise navigation)', () => {
  it('moves forward and backward inside the range', () => {
    expect(neighbourExerciseIndex(0, 3, 1)).toBe(1);
    expect(neighbourExerciseIndex(2, 3, -1)).toBe(1);
  });

  it('returns null at both ends', () => {
    expect(neighbourExerciseIndex(0, 3, -1)).toBeNull();
    expect(neighbourExerciseIndex(2, 3, 1)).toBeNull();
  });

  it('returns null for a single exercise or an empty set', () => {
    expect(neighbourExerciseIndex(0, 1, 1)).toBeNull();
    expect(neighbourExerciseIndex(0, 0, 1)).toBeNull();
  });
});

describe('scoreOfMove', () => {
  const moves = [
    { san: 'Qh5+', score: 350 },
    { san: 'Nf3', score: 330 },
  ];

  it('returns the engine score for a matching SAN move', () => {
    expect(scoreOfMove(moves, 'Nf3')).toBe(330);
  });

  it('returns undefined for a move the engine never scored', () => {
    expect(scoreOfMove(moves, 'h3')).toBeUndefined();
  });

  it('returns undefined when the response is missing', () => {
    expect(scoreOfMove(null, 'Nf3')).toBeUndefined();
    expect(scoreOfMove(undefined, 'Nf3')).toBeUndefined();
  });
});

describe('evaluateAttempt', () => {
  const mockExercise: CoachingExercise = {
    ply: 5,
    fenBefore: new Chess().fen(),
    turn: 'w',
    originalSan: 'd3',
    originalGrade: 'mistake',
    originalCpl: 180,
    originalComment: 'Missed great tactical move',
    bestSan: 'Qh5+',
    bestCp: 350,
    bestFrom: 'd1',
    bestTo: 'h5',
  };

  it('succeeds immediately when exact engine best move is played', () => {
    const res = evaluateAttempt('Qh5+', 350, mockExercise, 1);
    expect(res.status).toBe('success');
    expect(res.message).toContain('Excellent!');
  });

  it('succeeds when an alternative move is within EVAL_TOLERANCE_CP', () => {
    // Engine best is 350. Alternative is 330 (CPL 20 <= 35)
    const res = evaluateAttempt('Nf3', 330, mockExercise, 1);
    expect(res.status).toBe('success');
    expect(res.cpl).toBe(20);
    expect(res.cpl).toBeLessThanOrEqual(EVAL_TOLERANCE_CP);
    expect(res.message).toContain('Good move!');
  });

  it('fails and allows retry on attempt 1 when move is worse than tolerance', () => {
    // CPL is 350 - 250 = 100 > 35
    const res = evaluateAttempt('Nc3', 250, mockExercise, 1);
    expect(res.status).toBe('retry');
    expect(res.message).toContain('Try again');
  });

  it('fails and allows retry on attempt 2', () => {
    const res = evaluateAttempt('h3', 100, mockExercise, 2);
    expect(res.status).toBe('retry');
  });

  it('exhausts attempts on MAX_ATTEMPTS and reveals best move', () => {
    const res = evaluateAttempt('h3', 100, mockExercise, MAX_ATTEMPTS);
    expect(res.status).toBe('exhausted');
    expect(res.message).toContain(mockExercise.bestSan);
  });
});
