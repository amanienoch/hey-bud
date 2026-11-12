import type { PlyAnalysis } from '../coach/analysis';
import { GRADE_META } from '../coach/grades';
import type { CoachingExercise, AttemptResult } from '../coach/exercises';
import { MAX_ATTEMPTS } from '../coach/exercises';

type CoachPanelProps = {
  effectivePly: number;
  plyAnalysis: PlyAnalysis | null;
  analyzing: boolean;
  /** Interactive training props */
  exercise?: CoachingExercise | null;
  exerciseIndex?: number;
  totalExercises?: number;
  attemptCount?: number;
  attemptResult?: AttemptResult | null;
  isEvaluating?: boolean;
  onPrevExercise?: () => void;
  onNextExercise?: () => void;
  onExitExercise?: () => void;
  analysisError?: string | null;
  onRetryAnalysis?: () => void;
  onPlayBest?: () => void;
};

export function CoachPanel({
  effectivePly,
  plyAnalysis,
  analyzing,
  exercise,
  exerciseIndex = 0,
  totalExercises = 0,
  attemptCount = 0,
  attemptResult,
  isEvaluating = false,
  onPrevExercise,
  onNextExercise,
  onExitExercise,
  analysisError,
  onRetryAnalysis,
  onPlayBest,
}: CoachPanelProps) {
  // If in interactive exercise mode:
  if (exercise) {
    const isFinished = attemptResult?.status === 'success' || attemptResult?.status === 'exhausted';
    const moverName = exercise.turn === 'w' ? 'White' : 'Black';
    // "On attempt n" rather than "n attempts used": 1/3 reads better than 0/3
    // before the first move, and stays at 3/3 once the solution is revealed.
    const attemptNo = Math.min(attemptCount + (isFinished ? 0 : 1), MAX_ATTEMPTS);

    return (
      <div className='coach-panel coach-panel-training'>
        <div className='coach-panel-head coach-training-head'>
          <div className='coach-training-title'>
            <span className='coach-icon'>🎯</span> Practice Mistakes ({exerciseIndex + 1}/{totalExercises})
          </div>
          {onExitExercise && (
            <button className='link-btn coach-exit-btn' onClick={onExitExercise} title='Back to Review'>
              Exit Training ✕
            </button>
          )}
        </div>

        <div className='coach-training-body'>
          <div className='coach-prompt-row'>
            <span className='coach-prompt'>What would you play as {moverName}?</span>
            <span className='attempts-badge'>
              Attempts: {attemptNo}/{MAX_ATTEMPTS}
            </span>
          </div>

          {isEvaluating && (
            <div className='coach-evaluating'>
              <span className='spinner-dot' /> Coach is evaluating your move…
            </div>
          )}

          {!isEvaluating && attemptResult && (
            <div className={`coach-feedback coach-feedback-${attemptResult.status}`}>
              <div
                className='coach-feedback-msg'
                dangerouslySetInnerHTML={{ __html: formatComment(attemptResult.message) }}
              />

              {isFinished && (
                <div className='coach-solution-details'>
                  {attemptResult.score !== undefined && (
                    <div className='coach-solution-item'>
                      <span className='solution-label'>Your move:</span>{' '}
                      {formatCp(attemptResult.score)}
                      {(attemptResult.cpl ?? 0) > 0
                        ? ` — ${((attemptResult.cpl ?? 0) / 100).toFixed(2)} pawns behind the engine`
                        : ' — matching the engine'}
                    </div>
                  )}
                  <div className='coach-solution-item'>
                    <span className='solution-label'>Original Move:</span>{' '}
                    <span className='original-bad-move'>{exercise.originalSan}</span> ({exercise.originalGrade})
                  </div>
                  <div className='coach-solution-item'>
                    <span className='solution-label'>Engine Best:</span>{' '}
                    <strong className='solution-best-move'>{exercise.bestSan}</strong>
                  </div>
                  {exercise.originalComment && (
                    <div
                      className='coach-solution-lesson'
                      dangerouslySetInnerHTML={{ __html: formatComment(exercise.originalComment) }}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {!isEvaluating && !attemptResult && (
            <div className='coach-text coach-muted'>
              Make your move on the board to find a better continuation than the game.
            </div>
          )}

          <div className='coach-exercise-nav'>
            <button
              className='btn btn-secondary coach-nav-btn'
              onClick={onPrevExercise}
              disabled={exerciseIndex <= 0 || isEvaluating}
            >
              ← Previous
            </button>
            <button
              className='btn btn-secondary coach-nav-btn'
              onClick={onNextExercise}
              disabled={exerciseIndex >= totalExercises - 1 || isEvaluating}
            >
              Next →
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Normal review mode
  return (
    <div className='coach-panel'>
      <div className='coach-panel-head'>
        <span className='coach-icon'>🎓</span> Coach
      </div>
      {analyzing && <div className='coach-text coach-muted'>Analyzing this game…</div>}
      {!analyzing && !plyAnalysis && (
        <div className='coach-text coach-muted'>
          Step through the game with the arrows (←/→) to see what the coach thinks of each move.
        </div>
      )}
      {!analyzing && analysisError && (
        <div className='coach-text coach-feedback-mistake'>
          {analysisError}{' '}
          {onRetryAnalysis && (
            <button className='link-btn' onClick={onRetryAnalysis}>Retry</button>
          )}
        </div>
      )}
      {!analyzing && plyAnalysis && (
        <div className='coach-text'>
          <span
            className='grade-badge'
            style={{ color: GRADE_META[plyAnalysis.grade].color, borderColor: GRADE_META[plyAnalysis.grade].color }}
          >
            {GRADE_META[plyAnalysis.grade].icon} {GRADE_META[plyAnalysis.grade].label}
          </span>{' '}
          <span dangerouslySetInnerHTML={{ __html: formatComment(plyAnalysis.comment) }} />
          {plyAnalysis.grade !== 'best' && plyAnalysis.grade !== 'brilliant' && (
            <div className='coach-best'>
              Engine prefers <strong>{plyAnalysis.bestSan}</strong>
              {onPlayBest && plyAnalysis.bestFrom && plyAnalysis.bestTo && (
                <button className='link-btn' onClick={onPlayBest}>Play as variation</button>
              )}
            </div>
          )}
        </div>
      )}
      {effectivePly === 0 && (
        <div className='coach-hint'>You are at the starting position.</div>
      )}
    </div>
  );
}

// **bold** segments -> <strong>
function formatComment(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

// Centipawns -> pawn units. The engine encodes forced mate as |score| >= 90000.
function formatCp(cp: number): string {
  if (Math.abs(cp) >= 90000) return cp > 0 ? 'mate for you' : 'mate against you';
  return `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}

