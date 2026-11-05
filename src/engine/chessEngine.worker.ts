import type { ScoredMove } from './search';
import { analyzePosition, playSearch, MODIFIED_CONFIG } from './search';

export type RequestMessage =
  | { mode: 'analyze'; fen: string; maxTimeMs?: number }
  | { mode?: undefined; fen: string; level: number };

export type AnalyzeResponse = {
  fen: string;
  best: { from: string; to: string } | null;
  moves: ScoredMove[];
};

export type BotResponse = {
  fen: string;
  from: string;
  to: string;
  promotion?: string;
};

self.onmessage = (event: MessageEvent<RequestMessage>) => {
  const request = event.data;

  if (request.mode === 'analyze') {
    // Production gameplay + Coach use the Phase 1 search. Benchmarks import
    // BASELINE_CONFIG / MODIFIED_CONFIG from ./search directly.
    const result = analyzePosition(request.fen, request.maxTimeMs ?? 400, MODIFIED_CONFIG);
    (self as unknown as Worker).postMessage({
      fen: result.fen,
      best: result.best,
      moves: result.moves,
    } satisfies AnalyzeResponse);
    return;
  }

  const { fen, level } = request;
  const result = playSearch(fen, level, MODIFIED_CONFIG);
  if (!result) return;

  (self as unknown as Worker).postMessage({
    fen,
    from: result.from,
    to: result.to,
    promotion: result.promotion,
  } satisfies BotResponse);
};
