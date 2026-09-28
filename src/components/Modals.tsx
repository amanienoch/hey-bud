import type { Color, PieceSymbol } from 'chess.js';
import type { GameResult } from '../useChessGame';

const GLYPHS: Record<PieceSymbol, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};

type PromotionDialogProps = {
  color: Color;
  onSelect: (piece: PieceSymbol) => void;
  onCancel: () => void;
};

export function PromotionDialog({ color, onSelect, onCancel }: PromotionDialogProps) {
  const options: PieceSymbol[] = ['q', 'r', 'b', 'n'];
  return (
    <div className='overlay' onClick={onCancel}>
      <div className='promotion-dialog' onClick={(e) => e.stopPropagation()}>
        <p className='promotion-title'>Promote pawn to</p>
        <div className='promotion-options'>
          {options.map((piece) => (
            <button
              key={piece}
              className='promotion-option'
              onClick={() => onSelect(piece)}
              aria-label={`Promote to ${piece}`}
            >
              <span className={color === 'w' ? 'glyph-white piece-xl' : 'glyph-black piece-xl'}>
                {GLYPHS[piece]}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type GameOverModalProps = {
  result: NonNullable<GameResult>;
  onRematch: () => void;
  onClose: () => void;
};

export function GameOverModal({ result, onRematch, onClose }: GameOverModalProps) {
  const title =
    result.winner === null
      ? 'Draw'
      : result.winner === 'w'
        ? 'White wins'
        : 'Black wins';
  return (
    <div className='overlay'>
      <div className='game-over-modal'>
        <div className={`result-icon ${result.winner === null ? 'result-draw' : 'result-win'}`}>
          {result.winner === null ? '½' : '♚'}
        </div>
        <h2>{title}</h2>
        <p>by {result.reason}</p>
        <div className='modal-actions'>
          <button className='btn btn-primary' onClick={onRematch}>
            Rematch
          </button>
          <button className='btn btn-secondary' onClick={onClose}>
            Review board
          </button>
        </div>
      </div>
    </div>
  );
}
