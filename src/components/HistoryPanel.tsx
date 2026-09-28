import { useState } from 'react';
import type { GameReport } from '../coach/analysis';

export type SavedGame = {
  id: number;
  date: string;
  result: string;
  reason: string;
  moves: number;
  pgn: string;
  report?: GameReport;
};

type HistoryPanelProps = {
  games: SavedGame[];
  onLoad: (game: SavedGame) => void;
};

export function HistoryPanel({ games, onLoad }: HistoryPanelProps) {
  const [copiedId, setCopiedId] = useState<number | null>(null);

  async function copyPgn(game: SavedGame) {
    try {
      await navigator.clipboard.writeText(game.pgn);
      setCopiedId(game.id);
      setTimeout(() => setCopiedId((id) => (id === game.id ? null : id)), 1500);
    } catch {
      // clipboard unavailable
    }
  }

  if (games.length === 0) {
    return <div className='history-empty'>Finish a game and it will show up here.</div>;
  }

  return (
    <div className='history-list'>
      {games.map((game) => (
        <div className='history-row' key={game.id}>
          <span className={`badge badge-${game.result === '½-½' ? 'draw' : 'win'}`}>
            {game.result}
          </span>
          <span className='history-meta'>
            {game.reason} · {game.moves} moves · {game.date}
          </span>
          <span className='history-actions'>
            <button className='link-btn' onClick={() => void copyPgn(game)}>
              {copiedId === game.id ? 'Copied' : 'Copy PGN'}
            </button>
            <button className='link-btn' onClick={() => onLoad(game)}>
              Load
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
