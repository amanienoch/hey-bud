import type { ClockSnapshot, PositionInput, UciMove } from '../game/core';

export type EngineId = 'custom' | 'stockfish-lite' | 'stockfish-full';
export type EnginePurpose = 'gameplay' | 'analysis';
export type EngineScore =
  | { kind: 'cp'; value: number }
  | { kind: 'mate'; value: number };

export type EngineIdentity = {
  id: EngineId;
  name: string;
  version: string;
};

export type EngineRequestIdentity = {
  requestId: string;
  gameId: number;
  fen: string;
  history?: PositionInput;
  signal?: AbortSignal;
};

export type EnginePlayRequest = EngineRequestIdentity & {
  level: number;
  clock: ClockSnapshot;
  attempt: number;
  thinkBudgetMs: number;
};

export type EngineAnalysisRequest = EngineRequestIdentity & {
  maxTimeMs: number;
  multiPv?: number;
};

export type EnginePlayResult = {
  engine: EngineIdentity;
  move: UciMove;
  outcome: 'searched' | 'fallback' | 'terminal';
  move: UciMove | null;
  depthReached: number;
  nodes: number;
  elapsedMs: number;
};

export type EngineAnalysisLine = {
  move: UciMove;
  san: string;
  score: number;
  depth: number;
  pv: UciMove[];
};

export type EngineAnalysisResult = {
  engine: EngineIdentity;
  best: UciMove | null;
  lines: EngineAnalysisLine[];
  depthReached: number;
  nodes: number;
  elapsedMs: number;
};

export interface ChessEngine {
  readonly identity: EngineIdentity;
  play(request: EnginePlayRequest): Promise<EnginePlayResult>;
  analyze(request: EngineAnalysisRequest): Promise<EngineAnalysisResult | null>;
  cancel(requestId: string): void;
  dispose(): void;
}
