import { CustomEngineAdapter } from './customEngineAdapter';
import { EngineManager } from './engineManager';

export function createEngineManager(): EngineManager {
  const manager = new EngineManager();
  manager.register('custom', () => new CustomEngineAdapter({
    createPlayWorker: () => new Worker(new URL('./chessEngine.worker.ts', import.meta.url), { type: 'module' }),
    createAnalysisWorker: () => new Worker(new URL('./chessEngine.worker.ts', import.meta.url), { type: 'module' }),
  }));
  // Stockfish providers are intentionally registered in Phase 2, when their
  // licensed runtime assets are added. Missing providers fail explicitly.
  return manager;
}
