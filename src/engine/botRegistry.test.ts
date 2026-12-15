import { describe, expect, it } from 'vitest';
import { BOT_REGISTRY, MAXIMUS_MAXIMUM, getBotByLevel } from './botRegistry';

describe('bot registry', () => {
  it('defines the existing eight bots in stable level order', () => {
    expect(BOT_REGISTRY.map(({ name, rating, level }) => [name, rating, level])).toEqual([
      ['Pip', 250, 1],
      ['Sprout', 500, 2],
      ['Rocky', 800, 3],
      ['Blitz', 1100, 4],
      ['Vega', 1400, 5],
      ['Onyx', 1700, 6],
      ['Raptor', 2000, 7],
      ['Maximus', 2200, 8],
    ]);
  });

  it('assigns only Maximus to Stockfish Lite and preserves the custom search profile', () => {
    const maximus = getBotByLevel(8);
    expect(BOT_REGISTRY.slice(0, 7).every((bot) => bot.engine === 'custom')).toBe(true);
    expect(maximus?.engine).toBe('stockfish-lite');
    expect(maximus?.search).toEqual({ maxDepth: 4, noiseCp: 0, blunderChance: 0 });
  });

  it('makes Maximus Maximum strictly Full-only', () => {
    expect(MAXIMUS_MAXIMUM.engine).toBe('stockfish-full');
    expect(MAXIMUS_MAXIMUM.fallback).toBe('forbidden');
  });
});
