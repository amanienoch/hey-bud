import type { Grade } from './grades';
import { GRADE_META } from './grades';

export type CommentContext = {
  ply: number;
  grade: Grade;
  san: string;
  bestSan: string;
  cpl: number;
  piece: string | null;
  isCapture: boolean;
  gaveCheck: boolean;
  missedMate: boolean;
  allowedMate: boolean;
  earlyQueen: boolean;
  moverName: string;
};

const PIECE_NAMES: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function commentFor(ctx: CommentContext): string {
  const { grade, san, bestSan, cpl, missedMate, allowedMate, earlyQueen, moverName } = ctx;

  if (missedMate) {
    return `Missed a checkmate! **${bestSan}** would have ended the game on the spot.`;
  }
  if (allowedMate) {
    return `Careless — this allowed **${bestSan}**, and the opponent has a forced mate.`;
  }

  switch (grade) {
    case 'brilliant':
      return `Brilliant! **${san}** gives up material for a much bigger advantage. ${moverName} is playing with real flair.`;
    case 'best':
      if (cpl === 0 && ctx.isCapture) {
        return `Sharp — **${san}** is the strongest move here, winning material.`;
      }
      return `Excellent. **${san}** is the engine's top choice.`;
    case 'good': {
      if (earlyQueen) {
        return `**${san}** is fine, but bringing the queen out this early invites attacks. Develop knights and bishops first.`;
      }
      const tip = openingTip(ctx.ply);
      if (tip) return `**${san}** is reasonable. ${tip}`;
      return `Solid move. **${san}** keeps the position healthy.`;
    }
    case 'inaccuracy': {
      const loss = (cpl / 100).toFixed(1);
      return `A small slip — about ${loss} pawns of advantage fades. **${bestSan}** was more precise.`;
    }
    case 'mistake':
      return `A mistake. **${san}** hands over real value; **${bestSan}** would have kept things under control.`;
    case 'blunder': {
      const loss = (cpl / 100).toFixed(1);
      const pieceNote =
        ctx.piece && ctx.piece !== 'p'
          ? `That loses roughly ${loss} pawns of material.`
          : `That costs roughly ${loss} pawns of advantage.`;
      return `Blunder (${GRADE_META.blunder.icon}). ${pieceNote} The engine strongly prefers **${bestSan}**.`;
    }
  }
}

function openingTip(ply: number): string | null {
  if (ply === 1) return 'A classic start — fight for the center with 1.e4 or 1.d4.';
  if (ply === 2) return 'Mirror the center or challenge it — control of e4/d4 squares matters most here.';
  if (ply === 5) return 'Knights and bishops out early: develop before attacking.';
  if (ply === 7) return 'Castle within the first 10 moves to keep your king safe.';
  if (ply === 9) return 'Connect your rooks — they become powerful once the back rank is clear.';
  return null;
}

export function summaryLine(accuracy: number, blunders: number, mistakes: number): string {
  if (accuracy >= 90) return 'Outstanding play — almost engine-like precision.';
  if (accuracy >= 75) return 'Strong game with only a few slips.';
  if (accuracy >= 60) return 'Decent play, but there were real chances missed.';
  if (blunders >= 3) return 'Tough game — watch out for hanging pieces and tactics.';
  if (mistakes >= 3) return 'The middle game got away from you; look for the opponent’s threats before moving.';
  return 'Room to improve — focus on checking opponent threats before each move.';
}
