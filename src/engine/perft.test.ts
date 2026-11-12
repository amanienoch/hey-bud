import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { divide, perft } from './perft';
import { positionHistory, replayPosition } from '../game/core';

describe('perft correctness', () => {
  it('matches the standard starting-position counts', () => {
    const game = new Chess();
    expect(perft(game, 0)).toBe(1);
    expect(perft(game, 1)).toBe(20);
    expect(perft(game, 2)).toBe(400);
    expect(perft(game, 3)).toBe(8902);
  }, 30000);

  it('matches a tactical endgame reference count', () => {
    const fen = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1';
    expect(perft(fen, 1)).toBe(14);
    expect(perft(fen, 2)).toBe(191);
  }, 30000);

  it('keeps castling and en-passant moves legal', () => {
    const castling = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const castlingIds = castling.moves({ verbose: true }).map((move) => `${move.from}${move.to}`);
    expect(castlingIds).toContain('e1g1');
    expect(castlingIds).toContain('e1c1');

    const enPassant = new Chess('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    const ep = enPassant.moves({ verbose: true }).find((move) => move.from === 'e5' && move.to === 'd6');
    expect(ep?.isEnPassant()).toBe(true);
    enPassant.move(ep!);
    expect(enPassant.get('d5')).toBeUndefined();
    expect(enPassant.get('d6')?.type).toBe('p');
  });

  it('generates every legal promotion choice', () => {
    const game = new Chess('7k/P7/8/8/8/8/8/6K1 w - - 0 1');
    const promotions = game
      .moves({ verbose: true })
      .filter((move) => move.from === 'a7' && move.to === 'a8')
      .map((move) => move.promotion)
      .sort();
    expect(promotions).toEqual(['b', 'n', 'q', 'r']);
  });

  it('does not mutate the board while dividing a position', () => {
    const game = new Chess();
    const before = game.fen();
    const rows = divide(game, 2);
    expect(rows).toHaveLength(20);
    expect(game.fen()).toBe(before);
  });

  it('preserves custom-FEN history and repetition context', () => {
    const game = new Chess('4k3/8/8/8/8/8/8/4K3 b - - 0 1');
    for (const san of ['Kd7', 'Kd2', 'Ke8', 'Ke1', 'Kd7', 'Kd2', 'Ke8', 'Ke1']) game.move(san);
    const input = positionHistory(game);
    const replayed = replayPosition(input);
    expect(replayed?.fen()).toBe(game.fen());
    expect(replayed?.history().length).toBe(game.history().length);
    expect(replayed?.isThreefoldRepetition()).toBe(game.isThreefoldRepetition());
  });

  it('recognizes checkmate and stalemate as terminal positions', () => {
    const mate = new Chess('7k/6Q1/5K2/8/8/8/8/8 b - - 0 1');
    const stale = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(mate.isCheckmate()).toBe(true);
    expect(stale.isStalemate()).toBe(true);
    expect(perft(mate, 2)).toBe(0);
    expect(perft(stale, 2)).toBe(0);
  });
});
