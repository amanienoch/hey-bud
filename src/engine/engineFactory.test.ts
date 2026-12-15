import { describe, expect, it } from 'vitest';
import { createEngineManager } from './engineFactory';
import { EngineUnavailableError } from './engineManager';

describe('engine factory', () => {
  it('registers Stockfish Lite but deliberately leaves Full unavailable', () => {
    const manager = createEngineManager();
    expect(manager.resolve('stockfish-lite', 'gameplay').identity.id).toBe('stockfish-lite');
    expect(manager.resolve('stockfish-lite', 'analysis').identity.id).toBe('stockfish-lite');
    expect(() => manager.resolve('stockfish-full', 'gameplay')).toThrow(EngineUnavailableError);
    manager.dispose();
  });
});
