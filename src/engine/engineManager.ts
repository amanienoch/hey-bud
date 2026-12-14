import type { ChessEngine, EngineId, EnginePurpose } from './types';

export type EngineFactory = () => ChessEngine;

export class EngineUnavailableError extends Error {
  constructor(readonly engineId: EngineId, message = `Engine "${engineId}" is not registered.`) {
    super(message);
    this.name = 'EngineUnavailableError';
  }
}

/**
 * Owns engine instances and their lifecycle. Gameplay and analysis can be
 * resolved independently so a long analysis never monopolizes the play worker.
 */
export class EngineManager {
  private readonly factories = new Map<EngineId, EngineFactory>();
  private readonly instances = new Map<string, ChessEngine>();

  register(engineId: EngineId, factory: EngineFactory): void {
    if (this.factories.has(engineId)) {
      throw new Error(`Engine "${engineId}" is already registered.`);
    }
    this.factories.set(engineId, factory);
  }

  resolve(engineId: EngineId, purpose: EnginePurpose): ChessEngine {
    const factory = this.factories.get(engineId);
    if (!factory) throw new EngineUnavailableError(engineId);
    const key = `${engineId}:${purpose}`;
    let engine = this.instances.get(key);
    if (!engine) {
      engine = factory();
      this.instances.set(key, engine);
    }
    return engine;
  }

  cancel(engineId: EngineId, requestId: string, purpose?: EnginePurpose): void {
    for (const [key, engine] of this.instances) {
      if (key.startsWith(`${engineId}:`) && (!purpose || key === `${engineId}:${purpose}`)) {
        engine.cancel(requestId);
      }
    }
  }

  dispose(engineId?: EngineId, purpose?: EnginePurpose): void {
    for (const [key, engine] of this.instances) {
      if ((!engineId || key.startsWith(`${engineId}:`)) && (!purpose || key === `${engineId}:${purpose}`)) {
        engine.dispose();
        this.instances.delete(key);
      }
    }
  }
}
