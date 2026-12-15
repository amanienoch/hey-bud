import { CustomEngineAdapter } from './customEngineAdapter';
import { EngineManager } from './engineManager';
import { StockfishLiteAdapter } from './stockfishLiteAdapter';

export function createEngineManager(): EngineManager {
  const manager = new EngineManager();
  manager.register('custom', () => new CustomEngineAdapter({
    createPlayWorker: () => new Worker(new URL('./chessEngine.worker.ts', import.meta.url), { type: 'module' }),
    createAnalysisWorker: () => new Worker(new URL('./chessEngine.worker.ts', import.meta.url), { type: 'module' }),
  }));
  manager.register('stockfish-lite', () => new StockfishLiteAdapter());
  // Full Stockfish is intentionally not registered until Phase 3.
  return manager;
}
