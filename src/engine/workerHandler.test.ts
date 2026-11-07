import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  createBotResponse,
  handleMessage,
  type BotResponse,
  type PlayRequest,
  type WorkerResponse,
  type RequestMessage,
} from './chessEngine.worker';
import type { PlayResult } from './search';
import { positionHistory } from '../game/core';
import type { PositionInput } from '../game/core';

const START_FEN = new Chess().fen();
const CLOCK = { whiteMs: 600_000, blackMs: 600_000, timed: true };
let requestSequence = 0;

function historyAfter(...sans: string[]): PositionInput {
  const g = new Chess();
  for (const san of sans) g.move(san);
  return positionHistory(g);
}

function msg(data: RequestMessage): MessageEvent<RequestMessage> {
  return { data } as MessageEvent<RequestMessage>;
}

function capture() {
  const posted: WorkerResponse[] = [];
  return { posted, postMessage: (m: WorkerResponse) => posted.push(m) };
}

function playRequest(fen: string, level: number, history?: PositionInput): PlayRequest {
  requestSequence += 1;
  return {
    mode: 'play',
    requestId: `test-${requestSequence}`,
    gameId: 7,
    fen,
    level,
    history,
    clock: CLOCK,
    attempt: 0,
    thinkBudgetMs: 1800,
  };
}

describe('worker handleMessage — play path', () => {
  it('valid history -> a legal bestmove', () => {
    const g = new Chess();
    g.move('e4'); g.move('e5');
    const { posted, postMessage } = capture();
    const request = playRequest(g.fen(), 1, positionHistory(g));
    handleMessage(msg(request), postMessage);
    expect(posted.length).toBe(1);
    const m = posted[0] as BotResponse;
    expect(m.type).toBe('move');
    expect(m.requestId).toBe(request.requestId);
    expect(m.gameId).toBe(request.gameId);
    expect(m.fen).toBe(request.fen);
    expect(m.iterationCompleted).toBe(true);
    expect(m.depthReached).toBeGreaterThan(0);
    const legal = new Chess(g.fen()).moves({ verbose: true });
    expect(legal.some((lm) => lm.from === m.from && lm.to === m.to)).toBe(true);
  });

  it('invalid history -> error response, never a bestmove', () => {
    const { posted, postMessage } = capture();
    const request = playRequest(START_FEN, 1, { baseFen: 'bad', moves: [] });
    handleMessage(msg(request), postMessage);
    expect(posted.length).toBe(1);
    const m = posted[0] as { type?: string; reason?: string; from?: string };
    expect(m.type).toBe('error');
    expect(m.reason).toBe('invalid-history');
    expect(m.from).toBeUndefined();
    expect(posted[0].requestId).toBe(request.requestId);
    expect(posted[0].gameId).toBe(request.gameId);
  });

  it('mismatched history -> error response, never a bestmove', () => {
    const { posted, postMessage } = capture();
    const request = playRequest(START_FEN, 1, historyAfter('e4', 'e5'));
    handleMessage(msg(request), postMessage);
    expect(posted.length).toBe(1);
    const m = posted[0] as { type?: string; reason?: string; from?: string };
    expect(m.type).toBe('error');
    expect(m.reason).toBe('history-mismatch');
    expect(m.from).toBeUndefined();
    expect(posted[0].requestId).toBe(request.requestId);
  });

  it('request without history -> still returns a legal move', () => {
    const { posted, postMessage } = capture();
    const request = playRequest(START_FEN, 1);
    handleMessage(msg(request), postMessage);
    expect(posted.length).toBe(1);
    const m = posted[0] as BotResponse;
    expect(m.type).toBe('move');
    const legal = new Chess(START_FEN).moves({ verbose: true });
    expect(legal.some((lm) => lm.from === m.from && lm.to === m.to)).toBe(true);
  });

  it('returns a terminal result when there are no legal moves', () => {
    const { posted, postMessage } = capture();
    const request = playRequest('7k/6Q1/5K2/8/8/8/8/8 b - - 0 1', 8);
    handleMessage(msg(request), postMessage);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      type: 'terminal',
      mode: 'play',
      requestId: request.requestId,
      gameId: request.gameId,
      fen: request.fen,
      reason: 'no-legal-moves',
    });
  });

  it('preserves searched and depth-zero fallback metadata in worker responses', () => {
    const request = playRequest(START_FEN, 8);
    const stats = { nodes: 1, elapsedMs: 1, nps: 1000, depthReached: 1 };
    const searched: PlayResult = {
      from: 'e2',
      to: 'e4',
      stats,
      depthReached: 1,
      iterationCompleted: true,
    };
    const fallback: PlayResult = {
      from: 'e2',
      to: 'e4',
      stats: { ...stats, depthReached: 0 },
      depthReached: 0,
      iterationCompleted: false,
    };

    expect(createBotResponse(request, searched)).toMatchObject({
      outcome: 'searched',
      depthReached: 1,
      iterationCompleted: true,
      requestId: request.requestId,
    });
    expect(createBotResponse(request, fallback)).toMatchObject({
      outcome: 'fallback',
      depthReached: 0,
      iterationCompleted: false,
      requestId: request.requestId,
    });
  });
});

describe('worker handleMessage — analyze path', () => {
  it('invalid history -> error response, not an analysis result', () => {
    const { posted, postMessage } = capture();
    requestSequence += 1;
    const request: RequestMessage = {
      mode: 'analyze',
      requestId: `test-${requestSequence}`,
      gameId: 7,
      fen: START_FEN,
      maxTimeMs: 50,
      history: { baseFen: 'x', moves: [] },
    };
    handleMessage(
      msg(request),
      postMessage,
    );
    expect(posted.length).toBe(1);
    const m = posted[0] as { type?: string; moves?: unknown; requestId?: string; gameId?: number };
    expect(m.type).toBe('error');
    expect(m.moves).toBeUndefined(); // not a fake empty analysis
    expect(m.requestId).toBe(request.requestId);
    expect(m.gameId).toBe(request.gameId);
  });
});
