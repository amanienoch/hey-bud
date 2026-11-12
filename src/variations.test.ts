import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { createVariation, createVariationTree, buildLine, appendVariationMove, fingerprintForGame } from './variations';

function movesOf(pgn: string) {
  const game = new Chess();
  game.loadPgn(pgn);
  return game.history({ verbose: true }).map((move) => ({
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {}),
  }));
}

describe('persistent variation tree', () => {
  it('branches from the mainline without modifying the original', () => {
    const mainline = movesOf('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
    const tree = createVariationTree(mainline);
    const result = createVariation('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', tree, 'mainline', 6, {
      from: 'b5',
      to: 'c6',
    });
    expect(result).not.toBeNull();
    expect(tree.mainline).toHaveLength(6);
    const line = buildLine('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', result!.tree, result!.lineId);
    expect(line.sans.slice(0, 7)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6']);
  });

  it('supports nested branches and preserves the parent continuation', () => {
    const baseFen = new Chess().fen();
    const tree = createVariationTree(movesOf('1. e4 e5 2. Nf3'));
    const first = createVariation(baseFen, tree, 'mainline', 2, { from: 'd2', to: 'd4' })!;
    const second = appendVariationMove(baseFen, first.tree, first.lineId, first.cursor, { from: 'd7', to: 'd5' })!;
    const nested = createVariation(baseFen, second.tree, second.lineId, second.cursor, { from: 'c2', to: 'c4' })!;
    expect(buildLine(baseFen, nested.tree, nested.lineId).sans).toContain('c4');
    expect(buildLine(baseFen, second.tree, second.lineId).sans).toEqual(['e4', 'e5', 'd4', 'd5']);
  });

  it('keeps custom starting positions and stable fingerprints deterministic', () => {
    const baseFen = '8/8/8/8/8/8/4k3/4K3 b - - 0 1';
    const tree = createVariationTree([]);
    const result = createVariation(baseFen, tree, 'mainline', 0, { from: 'e2', to: 'e3' });
    expect(result).not.toBeNull();
    expect(buildLine(baseFen, result!.tree, result!.lineId).fens[0]).toBe(baseFen);
    expect(fingerprintForGame(baseFen, [])).toBe(fingerprintForGame(baseFen, []));
  });
});
