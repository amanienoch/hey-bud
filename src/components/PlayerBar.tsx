import type { Color, PieceSymbol } from 'chess.js';

const GLYPHS: Record<PieceSymbol, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};

function formatClock(ms: number) {
  const totalSeconds = ms / 1000;
  if (totalSeconds < 10) {
    return `0:0${Math.floor(totalSeconds)}.${Math.floor((ms % 1000) / 100)}`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

type PlayerBarProps = {
  color: Color;
  name: string;
  captured: PieceSymbol[];
  advantage: number;
  clockMs: number | null;
  active: boolean;
};

export function PlayerBar({ color, name, captured, advantage, clockMs, active }: PlayerBarProps) {
  return (
    <div className='player-bar'>
      <div className={`avatar avatar-${color}`}>
        <span className={color === 'w' ? 'glyph-white' : 'glyph-black'}>♚</span>
      </div>
      <div className='player-info'>
        <span className='player-name'>{name}</span>
        <span className='captured-row'>
          {captured.map((piece, i) => (
            <span
              key={`${piece}-${i}`}
              className={color === 'w' ? 'captured-black' : 'captured-white'}
            >
              {GLYPHS[piece]}
            </span>
          ))}
          {advantage > 0 && <span className='advantage'>+{advantage}</span>}
        </span>
      </div>
      {clockMs !== null && (
        <div className={`clock ${active ? 'clock-active' : ''}`}>{formatClock(clockMs)}</div>
      )}
    </div>
  );
}
