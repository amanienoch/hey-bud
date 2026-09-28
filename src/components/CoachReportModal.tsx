import type { GameReport } from '../coach/analysis';
import { GRADE_META, type Grade } from '../coach/grades';
import { summaryLine } from '../coach/commentary';

type CoachReportModalProps = {
  report: GameReport;
  whiteName: string;
  blackName: string;
  isBotGame: boolean;
  exerciseCount?: number;
  onStartTraining?: () => void;
  onReview: () => void;
  onClose: () => void;
};

const GRADE_ORDER: Grade[] = ['brilliant', 'best', 'good', 'inaccuracy', 'mistake', 'blunder'];

function AccuracyCard({ name, accuracy, counts }: { name: string; accuracy: number; counts: Record<Grade, number> }) {
  return (
    <div className='accuracy-card'>
      <div className='accuracy-head'>{name}</div>
      <div className='accuracy-value'>{accuracy}%</div>
      <div className='grade-counts'>
        {GRADE_ORDER.filter((g) => counts[g] > 0).map((g) => (
          <span key={g} className='grade-count' style={{ color: GRADE_META[g].color }}>
            {GRADE_META[g].icon} ×{counts[g]}
          </span>
        ))}
      </div>
    </div>
  );
}

export function CoachReportModal({
  report,
  whiteName,
  blackName,
  isBotGame,
  exerciseCount = 0,
  onStartTraining,
  onReview,
  onClose,
}: CoachReportModalProps) {
  const summaryFor = isBotGame
    ? summaryLine(report.accuracy.w, report.counts.w.blunder, report.counts.w.mistake)
    : null;

  return (
    <div className='overlay'>
      <div className='coach-report-modal'>
        <div className='result-icon result-coach'>🎓</div>
        <h2>Coach Report</h2>
        {report.opening && <p className='opening-name'>Opening: {report.opening}</p>}

        <div className='accuracy-row'>
          <AccuracyCard name={whiteName} accuracy={report.accuracy.w} counts={report.counts.w} />
          <AccuracyCard name={blackName} accuracy={report.accuracy.b} counts={report.counts.b} />
        </div>
        {summaryFor && <p className='coach-summary'>{summaryFor}</p>}

        <div className='modal-actions'>
          {exerciseCount > 0 && onStartTraining && (
            <button className='btn btn-primary' onClick={onStartTraining}>
              🎯 Practice Mistakes ({exerciseCount})
            </button>
          )}
          <button className={exerciseCount > 0 ? 'btn btn-secondary' : 'btn btn-primary'} onClick={onReview}>
            Review with Coach
          </button>
          <button className='btn btn-secondary' onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
