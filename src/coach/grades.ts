export type Grade =
  | 'brilliant'
  | 'best'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export const GRADE_META: Record<
  Grade,
  { label: string; icon: string; color: string }
> = {
  brilliant: { label: 'Brilliant', icon: '!!', color: '#26c2a3' },
  best: { label: 'Best', icon: '★', color: '#81b64c' },
  good: { label: 'Good', icon: '✓', color: '#95bb4a' },
  inaccuracy: { label: 'Inaccuracy', icon: '?!', color: '#f7c631' },
  mistake: { label: 'Mistake', icon: '?', color: '#ffa459' },
  blunder: { label: 'Blunder', icon: '??', color: '#fa412d' },
};

// Centipawn-loss thresholds (score is from the mover's perspective).
const BLUNDER_CPL = 300;
const MISTAKE_CPL = 120;
const INACCURACY_CPL = 50;
const GOOD_CPL = 15;

export function gradeFor(cpl: number): Grade {
  if (cpl <= GOOD_CPL) return 'best';
  if (cpl <= INACCURACY_CPL) return 'good';
  if (cpl <= MISTAKE_CPL) return 'inaccuracy';
  if (cpl <= BLUNDER_CPL) return 'mistake';
  return 'blunder';
}

// Lichess-style win-percentage curve (cp from the mover's perspective).
export function winPercent(cp: number): number {
  const clamped = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

// Per-move accuracy from the win% drop between best and played moves.
export function moveAccuracy(bestCp: number, playedCp: number): number {
  const delta = Math.max(0, winPercent(bestCp) - winPercent(playedCp));
  const raw = 103.1668 * Math.exp(-0.04354 * delta) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function accuracyFromMoves(moves: Array<{ bestCp: number; playedCp: number }>): number {
  if (moves.length === 0) return 100;
  const mean = moves.reduce((sum, m) => sum + moveAccuracy(m.bestCp, m.playedCp), 0) / moves.length;
  return Math.round(mean * 10) / 10;
}

export function gradeCounts(grades: readonly Grade[]): Record<Grade, number> {
  const counts = {
    brilliant: 0,
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
  for (const grade of grades) counts[grade] += 1;
  return counts;
}
