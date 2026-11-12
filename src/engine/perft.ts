import { Chess, type Move } from 'chess.js';

/**
 * Legal-move node counter used to validate the chess rules layer independently
 * from evaluation and search heuristics.
 */
export function perft(gameOrFen: Chess | string, depth: number): number {
  if (!Number.isSafeInteger(depth) || depth < 0) {
    throw new RangeError('Perft depth must be a non-negative integer.');
  }
  const game = typeof gameOrFen === 'string' ? new Chess(gameOrFen) : gameOrFen;
  if (depth === 0) return 1;

  let nodes = 0;
  for (const move of game.moves({ verbose: true })) {
    game.move(move);
    nodes += perft(game, depth - 1);
    game.undo();
  }
  return nodes;
}

export function divide(gameOrFen: Chess | string, depth: number): Array<{ move: Move; nodes: number }> {
  if (!Number.isSafeInteger(depth) || depth < 1) {
    throw new RangeError('Divide depth must be a positive integer.');
  }
  const game = typeof gameOrFen === 'string' ? new Chess(gameOrFen) : gameOrFen;
  const rows: Array<{ move: Move; nodes: number }> = [];
  for (const move of game.moves({ verbose: true })) {
    game.move(move);
    rows.push({ move, nodes: perft(game, depth - 1) });
    game.undo();
  }
  return rows;
}
