import { Chess, type Color } from 'chess.js';
import type { GameReport, PlyAnalysis } from './analysis';

/**
 * Centipawn evaluation tolerance for considering an alternative move "good enough".
 *
 * A move is accepted when it costs the mover no more than this many centipawns
 * compared with the engine's top move. 35cp (~1/3 pawn) is deliberately small:
 * it absorbs engine jitter and true transpositions (e.g. two move orders that
 * reach the same position) without ever accepting a move that actually loses
 * material or drops into a worse structure — those are 100cp+ differences.
 * Exact engine-move equality is therefore NOT required.
 */
export const EVAL_TOLERANCE_CP = 35;

/** Minimum centipawn loss for a plain "mistake" to become a training exercise. */
export const MAJOR_MISTAKE_CPL = 150;

/** Maximum allowed attempts before revealing the solution. */
export const MAX_ATTEMPTS = 3;

/**
 * Engine budget (ms) used to score a single user attempt. Matches the
 * post-game analysis budget so a fresh score is comparable with the
 * `bestCp` stored on the exercise.
 */
export const ATTEMPT_ANALYZE_MS = 1500;

export type CoachingExercise = {
  /** 1-based ply index of the mistake move in the game (e.g. ply 7 is White's 4th move) */
  ply: number;
  /** Full FEN string of the board BEFORE the move was made */
  fenBefore: string;
  /** Color to move ('w' or 'b') */
  turn: Color;
  /** The SAN move originally played in the game */
  originalSan: string;
  /** The grade assigned to the original move ('blunder' | 'mistake') */
  originalGrade: string;
  /** Centipawn loss of the original move */
  originalCpl: number;
  /** Original coach commentary on the blunder/mistake */
  originalComment: string;
  /** Engine's top recommendation SAN */
  bestSan: string;
  /** Engine's best score in centipawns */
  bestCp: number;
  /** Engine's best move start square (e.g. 'e2') */
  bestFrom: string;
  /** Engine's best move destination square (e.g. 'e4') */
  bestTo: string;
};

export type AttemptResult = {
  status: 'success' | 'retry' | 'exhausted';
  score?: number;
  cpl?: number;
  message: string;
  playedSan: string;
};

/**
 * Selects candidate exercises from a GameReport and positions list.
 * Focuses on critical mistakes: blunders, major mistakes (cpl >= 150), missed mates, or allowed mates.
 * In a bot game, optionally focuses only on the human player's moves (defaults to White).
 */
export function selectExercises(
  report: GameReport,
  positions: string[],
  humanColor: Color = 'w',
  isBotGame: boolean = false,
): CoachingExercise[] {
  const exercises: CoachingExercise[] = [];

  report.plies.forEach((plyAnalysis: PlyAnalysis, index: number) => {
    // ply is 1-based, index is 0-based
    const plyNumber = index + 1;
    const isMoverWhite = plyAnalysis.isMoverWhite;
    const moverColor: Color = isMoverWhite ? 'w' : 'b';

    // In bot games, only train the human player's mistakes
    if (isBotGame && moverColor !== humanColor) {
      return;
    }

    const isBlunder = plyAnalysis.grade === 'blunder';
    const isMajorMistake = plyAnalysis.grade === 'mistake' && plyAnalysis.cpl >= MAJOR_MISTAKE_CPL;
    const isMissedMate = plyAnalysis.bestCp >= 90000 && plyAnalysis.cpl > 50;
    const isAllowedMate = plyAnalysis.playedCp <= -90000 && plyAnalysis.bestCp > -90000;

    if (isBlunder || isMajorMistake || isMissedMate || isAllowedMate) {
      const fenBefore = positions[index];
      if (!fenBefore) return;

      // Ensure position is valid chess position before creating exercise
      try {
        const testGame = new Chess(fenBefore);
        if (testGame.turn() !== moverColor) return;
      } catch {
        return;
      }

      exercises.push({
        ply: plyNumber,
        fenBefore,
        turn: moverColor,
        originalSan: plyAnalysis.playedSan,
        originalGrade: plyAnalysis.grade,
        originalCpl: plyAnalysis.cpl,
        originalComment: plyAnalysis.comment,
        bestSan: plyAnalysis.bestSan,
        bestCp: plyAnalysis.bestCp,
        bestFrom: plyAnalysis.bestFrom,
        bestTo: plyAnalysis.bestTo,
      });
    }
  });

  return exercises;
}

/**
 * Pure navigation helper: the index of the previous (`delta = -1`) or next
 * (`delta = 1`) exercise, or `null` when the user is already at that end.
 * Keeps the training UI's Previous/Next buttons testable without React.
 */
export function neighbourExerciseIndex(
  current: number,
  total: number,
  delta: -1 | 1,
): number | null {
  if (current < 0 || current >= total) return null;
  const next = current + delta;
  if (next < 0 || next >= total) return null;
  return next;
}

/**
 * Looks up the engine's score for a given move in an `analyze` response.
 * Scores are always from the perspective of the side to move at the root
 * position, i.e. the same coordinate system as `CoachingExercise.bestCp`.
 * Returns `undefined` when the move was never scored (engine aborted the
 * iteration before reaching it), which callers treat as "no score available".
 */
export function scoreOfMove(
  engineMoves: ReadonlyArray<{ san: string; score: number }> | undefined | null,
  san: string,
): number | undefined {
  const entry = engineMoves?.find((m) => m.san === san);
  if (!entry || !Number.isFinite(entry.score)) return undefined;
  return entry.score;
}

/**
 * Evaluates a user's attempted move against the exercise criteria.
 *
 * Judging rules (in order):
 *  1. Playing the engine's exact best move is always a success.
 *  2. Otherwise the move is accepted when it stays within `EVAL_TOLERANCE_CP`
 *     of the engine's best score — a different move with essentially the same
 *     evaluation counts as correct.
 *  3. Otherwise the attempt failed: the user gets another try until
 *     `MAX_ATTEMPTS`, after which the solution is revealed.
 *
 * @param playedSan The SAN string of the move played by the user
 * @param playedScore The centipawn score of the played move (from the mover's perspective)
 * @param exercise The coaching exercise
 * @param currentAttemptCount Current number of attempts including this one (1, 2, or 3)
 * @param freshBestCp Optional best score from the same engine run that produced
 *   `playedScore`. When given it is used as the comparison baseline so both
 *   numbers come from one search iteration; the stored `exercise.bestCp` from
 *   the post-game report is the fallback.
 */
export function evaluateAttempt(
  playedSan: string,
  playedScore: number | undefined,
  exercise: CoachingExercise,
  currentAttemptCount: number,
  freshBestCp?: number,
): AttemptResult {
  // If the user played the exact best move, it is an immediate success
  const isExactBest = playedSan === exercise.bestSan;
  const bestCp =
    freshBestCp !== undefined && Number.isFinite(freshBestCp) ? freshBestCp : exercise.bestCp;

  let isTolerated = false;
  let cpl = 0;

  if (playedScore !== undefined && Number.isFinite(playedScore) && Number.isFinite(bestCp)) {
    cpl = Math.max(0, bestCp - playedScore);
    isTolerated = cpl <= EVAL_TOLERANCE_CP;
  }

  if (isExactBest || isTolerated) {
    const praise = isExactBest
      ? `Excellent! **${playedSan}** is the top engine move.`
      : `Good move! **${playedSan}** is strong and stays within ${EVAL_TOLERANCE_CP}cp of the engine's choice.`;

    return {
      status: 'success',
      score: playedScore,
      cpl,
      message: praise,
      playedSan,
    };
  }

  // If not successful, check whether attempts are exhausted
  if (currentAttemptCount >= MAX_ATTEMPTS) {
    return {
      status: 'exhausted',
      score: playedScore,
      cpl,
      message: `Out of attempts. The best move was **${exercise.bestSan}**.`,
      playedSan,
    };
  }

  return {
    status: 'retry',
    score: playedScore,
    cpl,
    message: `Not quite. **${playedSan}** isn't the best choice here. Try again!`,
    playedSan,
  };
}
