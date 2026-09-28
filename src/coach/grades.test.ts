import { describe, it, expect } from 'vitest';
import { gradeFor, winPercent, moveAccuracy, accuracyFromMoves, gradeCounts } from './grades';

describe('gradeFor', () => {
  it('returns best for cpl <= 15', () => {
    expect(gradeFor(0)).toBe('best');
    expect(gradeFor(15)).toBe('best');
  });

  it('returns good for cpl 16-50', () => {
    expect(gradeFor(16)).toBe('good');
    expect(gradeFor(50)).toBe('good');
  });

  it('returns inaccuracy for cpl 51-120', () => {
    expect(gradeFor(51)).toBe('inaccuracy');
    expect(gradeFor(120)).toBe('inaccuracy');
  });

  it('returns mistake for cpl 121-300', () => {
    expect(gradeFor(121)).toBe('mistake');
    expect(gradeFor(300)).toBe('mistake');
  });

  it('returns blunder for cpl > 300', () => {
    expect(gradeFor(301)).toBe('blunder');
    expect(gradeFor(500)).toBe('blunder');
  });
});

describe('winPercent', () => {
  it('returns 50 for cp 0', () => {
    expect(winPercent(0)).toBeCloseTo(50, 1);
  });

  it('returns > 50 for positive cp', () => {
    expect(winPercent(100)).toBeGreaterThan(50);
  });

  it('returns < 50 for negative cp', () => {
    expect(winPercent(-100)).toBeLessThan(50);
  });

  it('clamps at extremes', () => {
    expect(winPercent(1500)).toBeCloseTo(100, 0);
    expect(winPercent(-1500)).toBeCloseTo(0, 0);
  });
});

describe('moveAccuracy', () => {
  it('returns 100 when best equals played', () => {
    expect(moveAccuracy(100, 100)).toBeCloseTo(100, 1);
  });

  it('returns < 100 when played is worse', () => {
    expect(moveAccuracy(100, 0)).toBeLessThan(100);
  });

  it('returns near 0 for huge blunders', () => {
    // Lichess-style curve has a non-zero floor (~1.2) even for massive blunders.
    const acc = moveAccuracy(500, -500);
    expect(acc).toBeGreaterThan(0);
    expect(acc).toBeLessThan(5);
  });
});

describe('accuracyFromMoves', () => {
  it('returns 100 for empty array', () => {
    expect(accuracyFromMoves([])).toBe(100);
  });

  it('returns 100 when all moves are best', () => {
    const moves = [
      { bestCp: 100, playedCp: 100 },
      { bestCp: 50, playedCp: 50 },
    ];
    expect(accuracyFromMoves(moves)).toBeCloseTo(100, 1);
  });

  it('returns < 100 when some moves are worse', () => {
    const moves = [
      { bestCp: 100, playedCp: 100 },
      { bestCp: 100, playedCp: 0 },
    ];
    const acc = accuracyFromMoves(moves);
    expect(acc).toBeLessThan(100);
    expect(acc).toBeGreaterThan(0);
  });
});

describe('gradeCounts', () => {
  it('counts grades correctly', () => {
    const grades = ['best', 'best', 'blunder', 'good'] as const;
    const counts = gradeCounts(grades);
    expect(counts.best).toBe(2);
    expect(counts.blunder).toBe(1);
    expect(counts.good).toBe(1);
    expect(counts.mistake).toBe(0);
  });
});