import type { ExplorationState } from '../exploration';
import { turnOf } from '../exploration';

type ExplorationPanelProps = {
  exploration: ExplorationState;
  onReset: () => void;
  onExit: () => void;
};

export function ExplorationPanel({ exploration, onReset, onExit }: ExplorationPanelProps) {
  const turn = turnOf(exploration.fen);
  const moveCount = exploration.variation.length;

  return (
    <div className='coach-panel coach-panel-training' data-testid='exploration-panel'>
      <div className='coach-panel-head coach-training-head'>
        <div className='coach-training-title'>
          <span className='coach-icon'>🧪</span> Exploring
          <span className='exploration-badge'>EXPERIMENTAL</span>
        </div>
        <button className='link-btn coach-exit-btn' onClick={onExit} title='Back to review'>
          Exit ✕
        </button>
      </div>

      <div className='coach-training-body'>
        <div className='coach-prompt-row'>
          <span className='coach-prompt'>
            {turn === 'w' ? 'White' : 'Black'} to move
            {exploration.terminal === 'checkmate'
              ? ' — checkmate'
              : exploration.terminal === 'stalemate'
                ? ' — stalemate'
                : exploration.terminal === 'draw'
                  ? ' — drawn position'
                  : ''}
          </span>
          <span className='attempts-badge'>+{moveCount} experimental</span>
        </div>

        {moveCount === 0 ? (
          <div className='coach-text coach-muted'>
            Branched from review move {exploration.startPly}. Play either side freely — the
            original game is untouched.
          </div>
        ) : (
          <div className='exploration-variation' aria-label='Experimental variation'>
            {exploration.variation.map((san, i) => {
              const absolutePly = exploration.startPly + i;
              const moverWhite = absolutePly % 2 === 0;
              const moveNo = Math.floor(absolutePly / 2) + 1;
              const showNumber = moverWhite || i === 0;
              return (
                <span key={`${i}-${san}`} className='exploration-move'>
                  {showNumber && (
                    <span className='exploration-move-no'>
                      {moverWhite ? `${moveNo}.` : `${moveNo}…`}
                    </span>
                  )}
                  {san}
                </span>
              );
            })}
          </div>
        )}

        <div className='coach-exercise-nav'>
          <button
            className='btn btn-secondary coach-nav-btn'
            onClick={onReset}
            disabled={moveCount === 0}
            title='Return to the branching position and clear the variation'
          >
            ↺ Reset
          </button>
          <button
            className='btn btn-secondary coach-nav-btn'
            onClick={onExit}
            title='Return to the original review position'
          >
            ← Back to review
          </button>
        </div>
      </div>
    </div>
  );
}
