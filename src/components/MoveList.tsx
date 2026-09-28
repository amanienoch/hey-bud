import { useEffect, useRef } from 'react';
import type { PlyAnalysis } from '../coach/analysis';
import { GRADE_META } from '../coach/grades';

type MoveListProps = {
  sanHistory: string[];
  effectivePly: number;
  onGoToPly: (ply: number) => void;
  plies?: PlyAnalysis[];
};

function Badge({ ply }: { ply: PlyAnalysis }) {
  const meta = GRADE_META[ply.grade];
  return (
    <span className='move-badge' style={{ color: meta.color }} title={meta.label}>
      {meta.icon}
    </span>
  );
}

export function MoveList({ sanHistory, effectivePly, onGoToPly, plies }: MoveListProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [sanHistory.length]);

  const rows = [];
  for (let i = 0; i < sanHistory.length; i += 2) {
    rows.push({
      number: i / 2 + 1,
      white: sanHistory[i],
      black: sanHistory[i + 1] ?? '',
    });
  }

  return (
    <div className='move-list' ref={listRef}>
      {rows.length === 0 && <div className='move-list-empty'>No moves yet — white starts.</div>}
      {rows.map((row) => {
        const whitePly = row.number * 2 - 1;
        const blackPly = row.number * 2;
        return (
          <div className='move-row' key={row.number}>
            <span className='move-number'>{row.number}.</span>
            <button
              className={`move-san move-btn ${effectivePly === whitePly ? 'move-active' : ''}`}
              onClick={() => onGoToPly(whitePly)}
            >
              {row.white}
              {plies?.[whitePly - 1] && <Badge ply={plies[whitePly - 1]} />}
            </button>
            {row.black ? (
              <button
                className={`move-san move-btn ${effectivePly === blackPly ? 'move-active' : ''}`}
                onClick={() => onGoToPly(blackPly)}
              >
                {row.black}
                {plies?.[blackPly - 1] && <Badge ply={plies[blackPly - 1]} />}
              </button>
            ) : (
              <span className='move-san' />
            )}
          </div>
        );
      })}
    </div>
  );
}
