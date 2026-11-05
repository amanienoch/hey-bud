import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Chess } from 'chess.js';
import { ExplorationPanel } from './ExplorationPanel';
import { createExploration, applyExplorationMove } from '../exploration';

function stateWith(...sans: string[]) {
  // Branch from the start position, then play the variation on the sandbox.
  const start = new Chess();
  let s = createExploration(start.fen(), 0);
  for (const san of sans) {
    const probe = new Chess(s.fen);
    const move = probe.moves({ verbose: true }).find((m) => m.san === san)!;
    s = applyExplorationMove(s, move.from, move.to, move.promotion);
  }
  return s;
}

describe('ExplorationPanel', () => {
  it('shows an empty state before any experimental move', () => {
    const html = renderToStaticMarkup(
      <ExplorationPanel exploration={stateWith()} onReset={() => {}} onExit={() => {}} />,
    );
    expect(html).toContain('Exploring');
    expect(html).toContain('EXPERIMENTAL');
    expect(html).toContain('White to move');
    expect(html).toContain('original game is untouched');
  });

  it('lists the experimental variation and side to move', () => {
    const html = renderToStaticMarkup(
      <ExplorationPanel
        exploration={stateWith('e4', 'e5', 'Nf3')}
        onReset={() => {}}
        onExit={() => {}}
      />,
    );
    expect(html).toContain('Black to move');
    expect(html).toContain('e4');
    expect(html).toContain('Nf3');
    expect(html).toContain('+3 experimental');
  });

  it('disables reset when the variation is empty', () => {
    const html = renderToStaticMarkup(
      <ExplorationPanel exploration={stateWith()} onReset={() => {}} onExit={() => {}} />,
    );
    expect(html).toContain('disabled');
  });
});
