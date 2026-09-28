import type { PlyAnalysis } from '../coach/analysis';
import { GRADE_META } from '../coach/grades';

type CoachPanelProps = {
  effectivePly: number;
  plyAnalysis: PlyAnalysis | null;
  analyzing: boolean;
};

export function CoachPanel({ effectivePly, plyAnalysis, analyzing }: CoachPanelProps) {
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
