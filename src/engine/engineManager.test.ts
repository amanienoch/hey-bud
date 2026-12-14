import { describe, expect, it, vi } from 'vitest';
import { EngineManager, EngineUnavailableError } from './engineManager';
import type { ChessEngine } from './types';

function fakeEngine(): ChessEngine {
  return {
    identity: { id: 'custom', name: 'Custom', version: 'test' },
    play: vi.fn(),
    analyze: vi.fn(),
    cancel: vi.fn(),
    dispose: vi.fn(),
  };
}

describe('EngineManager', () => {
  it('creates one instance per engine and purpose', () => {
    const manager = new EngineManager();
    const factory = vi.fn(fakeEngine);
    manager.register('custom', factory);
    const gameplay = manager.resolve('custom', 'gameplay');
    expect(manager.resolve('custom', 'gameplay')).toBe(gameplay);
    expect(manager.resolve('custom', 'analysis')).not.toBe(gameplay);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('requires explicit registration', () => {
    const manager = new EngineManager();
    expect(() => manager.resolve('stockfish-full', 'gameplay')).toThrow(EngineUnavailableError);
  });

  it('cancels and disposes the requested engine instances', () => {
    const manager = new EngineManager();
    const engine = fakeEngine();
    manager.register('custom', () => engine);
    manager.resolve('custom', 'gameplay');
    manager.resolve('custom', 'analysis');
    manager.cancel('custom', 'request-1');
    expect(engine.cancel).toHaveBeenCalledTimes(2);
    manager.dispose('custom');
    expect(engine.dispose).toHaveBeenCalledTimes(2);
  });
});
