import { describe, it, expect } from 'vitest';
import { commentFor } from './commentary';

describe('commentFor', () => {
  it('identifies missed mate', () => {
    const ctx = {
      ply: 10,
      grade: 'best' as const,
      san: 'Qh5',
      bestSan: 'Qh7#',
      cpl: 0,
      piece: 'q',
      isCapture: false,
      gaveCheck: false,
      missedMate: true,
      allowedMate: false,
      earlyQueen: false,
      moverName: 'White',
    };
    const comment = commentFor(ctx);
    expect(comment).toContain('Missed a checkmate');
    expect(comment).toContain('Qh7#');
  });

  it('identifies allowed mate', () => {
    const ctx = {
      ply: 12,
      grade: 'blunder' as const,
      san: 'Nf3',
      bestSan: 'Kg1',
      cpl: 400,
      piece: 'n',
      isCapture: false,
      gaveCheck: false,
      missedMate: false,
      allowedMate: true,
      earlyQueen: false,
      moverName: 'Black',
    };
    const comment = commentFor(ctx);
    expect(comment).toContain('allowed');
    expect(comment).toContain('forced mate');
  });

  it('generates brilliant comment', () => {
    const ctx = {
      ply: 15,
      grade: 'brilliant' as const,
      san: 'Nxf7',
      bestSan: 'Nxf7',
      cpl: 5,
      piece: 'n',
      isCapture: true,
      gaveCheck: true,
      missedMate: false,
      allowedMate: false,
      earlyQueen: false,
      moverName: 'White',
    };
    const comment = commentFor(ctx);
    expect(comment).toContain('Brilliant');
    expect(comment).toContain('Nxf7');
  });

  it('generates blunder comment with CPL', () => {
    const ctx = {
      ply: 20,
      grade: 'blunder' as const,
      san: 'Qd1',
      bestSan: 'Qe2',
      cpl: 350,
      piece: 'q',
      isCapture: false,
      gaveCheck: false,
      missedMate: false,
      allowedMate: false,
      earlyQueen: false,
      moverName: 'Black',
    };
    const comment = commentFor(ctx);
    expect(comment).toContain('Blunder');
    expect(comment).toContain('3.5');
  });

  it('warns about early queen', () => {
    const ctx = {
      ply: 3,
      grade: 'good' as const,
      san: 'Qh5',
      bestSan: 'Nf3',
      cpl: 20,
      piece: 'q',
      isCapture: false,
      gaveCheck: false,
      missedMate: false,
      allowedMate: false,
      earlyQueen: true,
      moverName: 'White',
    };
    const comment = commentFor(ctx);
    expect(comment).toContain('early');
    expect(comment).toContain('invites attacks');
  });
});