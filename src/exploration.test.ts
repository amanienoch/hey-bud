import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  createExploration,
  applyExplorationMove,
  resetExploration,
  takebackExploration,
  movesForSquare,
  isPromotionMove,
  turnOf,
  explorationPositionInput,
} from './exploration';

function gameAfter(...sans: string[]): Chess {
  const board = new Chess();
  for (const san of sans) board.move(san);
  return board;
}

describe('exploration state machine', () => {
  it('initializes from the selected review position', () => {
    const game = gameAfter('e4', 'e5', 'Nf3');
    const replay = new Chess();
    const positions = [replay.fen()];
    for (const san of gameAfter('e4', 'e5', 'Nf3').history({ verbose: true })) {
      replay.move({ from: san.from, to: san.to, promotion: san.promotion });
      positions.push(replay.fen());
    }
    const startFen = positions[2]; // after 1...e5
    const state = createExploration(startFen, 2);
    expect(state.startFen).toBe(startFen);
    expect(state.startPly).toBe(2);
    expect(state.fen).toBe(startFen);
    expect(state.variation).toEqual([]);
    expect(state.lastMove).toBeNull();
  });

  it('applies legal moves and extends the variation', () => {
    const game = gameAfter('e4', 'e5');
    const state = createExploration(game.fen(), 2);
    const next = applyExplorationMove(state, 'g1', 'f3');
    expect(next).not.toBe(state);
    expect(next.variation).toEqual(['Nf3']);
    expect(next.lastMove).toEqual({ from: 'g1', to: 'f3' });
    expect(new Chess(next.fen).turn()).toBe('b');
  });

  it('rejects illegal moves by returning the same state', () => {
    const state = createExploration(new Chess().fen(), 0);
    const next = applyExplorationMove(state, 'e2', 'e5'); // pawn cannot jump 3
    expect(next).toBe(state);
    expect(state.variation).toEqual([]);
  });

  it('reset restores the exact starting FEN and clears the variation', () => {
    const game = gameAfter('e4', 'e5');
    let state = createExploration(game.fen(), 2);
    state = applyExplorationMove(state, 'g1', 'f3');
    state = applyExplorationMove(state, 'b8', 'c6');
    expect(state.variation.length).toBe(2);
    const reset = resetExploration(state);
    expect(reset.fen).toBe(state.startFen);
    expect(reset.variation).toEqual([]);
    expect(reset.lastMove).toBeNull();
    // Reset keeps the branch anchor so exit still works.
    expect(reset.startFen).toBe(state.startFen);
    expect(reset.startPly).toBe(2);
  });

  it('handles captures, castling and en passant via chess.js rules', () => {
    // Capture
    let state = createExploration(gameAfter('e4', 'd5').fen(), 2);
    state = applyExplorationMove(state, 'e4', 'd5');
    expect(state.variation).toEqual(['exd5']);

    // Castling (legal short castle for White): Bb5-free line so O-O is legal.
    const castleGame = gameAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O');
    expect(castleGame.history()[castleGame.history().length - 1]).toBe('O-O');
    expect(castleGame.get('g1')).toEqual({ type: 'k', color: 'w' });
    expect(castleGame.get('f1')).toEqual({ type: 'r', color: 'w' });

    // En passant: 1.e4 Nf6 2.e5 d5 -> exd6 e.p.
    let ep = createExploration(gameAfter('e4', 'Nf6', 'e5', 'd5').fen(), 4);
    ep = applyExplorationMove(ep, 'e5', 'd6');
    expect(ep.variation[0]).toContain('xd6');
  });

  it('detects checkmate terminal state', () => {
    // Fool's mate setup: 1.f3 e5 2.g4, Black to play Qh4#
    const state = createExploration(gameAfter('f3', 'e5', 'g4').fen(), 3);
    const next = applyExplorationMove(state, 'd8', 'h4');
    expect(next.variation).toEqual(['Qh4#']);
    expect(next.terminal).toBe('checkmate');
  });

  it('exposes legal targets and promotion detection for the board UI', () => {
    const start = new Chess().fen();
    const targets = movesForSquare(start, 'e2');
    expect(targets.map((m) => m.to).sort()).toEqual(['e3', 'e4']);
    expect(isPromotionMove(start, 'e2', 'e4')).toBe(false);

    // White pawn on 7th rank can promote.
    const promo = new Chess('8/2P5/8/8/8/1k6/8/4K3 w - - 0 1');
    expect(isPromotionMove(promo.fen(), 'c7', 'c8')).toBe(true);
    const promoted = applyExplorationMove(
      createExploration(promo.fen(), 0),
      'c7',
      'c8',
      'q',
    );
    expect(promoted.variation).toEqual(['c8=Q']);
  });

  it('reports side to move for the current exploratory position', () => {
    expect(turnOf(new Chess().fen())).toBe('w');
    expect(turnOf(gameAfter('e4').fen())).toBe('b');
  });

  it('takes back one move and keeps the branch anchor', () => {
    const game = gameAfter('e4', 'e5');
    let state = createExploration(game.fen(), 2);
    state = applyExplorationMove(state, 'g1', 'f3');
    state = applyExplorationMove(state, 'b8', 'c6');
    state = takebackExploration(state);
    expect(state.variation).toEqual(['Nf3']);
    expect(state.lastMove).toEqual({ from: 'g1', to: 'f3' });
    expect(state.startFen).toBe(game.fen());
    state = takebackExploration(state);
    expect(state.variation).toEqual([]);
    expect(state.fen).toBe(state.startFen);
    expect(state.lastMove).toBeNull();
  });

  it('does not mutate the original game when exploring (PGN/move list intact)', () => {
    const original = gameAfter('e4', 'e5', 'Nf3', 'Nc6');
    const pgnBefore = original.pgn();
    const historyBefore = original.history();
    const startFen = new Chess(original.fen()).fen();

    let sandbox = createExploration(startFen, 4);
    sandbox = applyExplorationMove(sandbox, 'f1', 'b5');
    sandbox = applyExplorationMove(sandbox, 'a7', 'a6');
    sandbox = resetExploration(sandbox);

    expect(original.pgn()).toBe(pgnBefore);
    expect(original.history()).toEqual(historyBefore);
    expect(sandbox.startFen).toBe(startFen);
    expect(sandbox.startPly).toBe(4);
  });

  it('tracks a UCI variation in parallel with SAN for the engine', () => {
    let s = createExploration(gameAfter('e4', 'e5').fen(), 2);
    s = applyExplorationMove(s, 'g1', 'f3'); // Nf3
    s = applyExplorationMove(s, 'b8', 'c6'); // Nc6
    expect(s.variation).toEqual(['Nf3', 'Nc6']);
    expect(s.variationUci).toEqual([
      { from: 'g1', to: 'f3' },
      { from: 'b8', to: 'c6' },
    ]);

    // Reconstructable: base FEN + UCI variation reproduces the sandbox FEN.
    const input = explorationPositionInput(s);
    expect(input.baseFen).toBe(s.startFen);
    const replay = new Chess(input.baseFen);
    for (const m of input.moves) replay.move({ from: m.from, to: m.to, promotion: m.promotion });
    expect(replay.fen()).toBe(s.fen);

    // Takeback keeps the two lists in lock-step.
    s = takebackExploration(s);
    expect(s.variation).toEqual(['Nf3']);
    expect(s.variationUci).toEqual([{ from: 'g1', to: 'f3' }]);
  });

  it('records promotion in UCI form inside the variation', () => {
    const promo = new Chess('8/2P5/8/8/8/1k6/8/4K3 w - - 0 1');
    const s = applyExplorationMove(createExploration(promo.fen(), 0), 'c7', 'c8', 'q');
    expect(s.variation).toEqual(['c8=Q']);
    expect(s.variationUci).toEqual([{ from: 'c7', to: 'c8', promotion: 'q' }]);
  });
});
