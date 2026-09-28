import { describe, it, expect } from 'vitest';
import { detectOpening } from './openings';

describe('detectOpening', () => {
  it('returns null for empty history', () => {
    expect(detectOpening([])).toBeNull();
  });

  it('detects Ruy Lopez', () => {
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'];
    expect(detectOpening(moves)).toBe('Ruy López');
  });

  it('detects Italian Game', () => {
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'];
    expect(detectOpening(moves)).toBe('Italian Game');
  });

  it('detects Sicilian Defense', () => {
    const moves = ['e4', 'c5'];
    expect(detectOpening(moves)).toBe('Sicilian Defense');
  });

  it('detects French Defense', () => {
    const moves = ['e4', 'e6'];
    expect(detectOpening(moves)).toBe('French Defense');
  });

  it('returns longest match (Ruy Lopez over Open Game)', () => {
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'];
    expect(detectOpening(moves)).toBe('Ruy López');
  });

  it('detects Queen\'s Gambit', () => {
    const moves = ['d4', 'd5', 'c4'];
    expect(detectOpening(moves)).toBe("Queen's Gambit");
  });

  it('returns null for unknown opening', () => {
    const moves = ['a3', 'h6'];
    expect(detectOpening(moves)).toBeNull();
  });
});