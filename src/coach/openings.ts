// Longest-prefix opening lookup keyed by SAN move sequences (lowercased,
// space-separated, e.g. "e4 e5 nf3 nc6 bb5").
const OPENINGS: Array<[string, string]> = [
  ['e4 e5 nf3 nc6 bb5', 'Ruy López'],
  ['e4 e5 nf3 nc6 bc4', 'Italian Game'],
  ['e4 e5 nf3 nc6 d4', 'Scotch Game'],
  ['e4 e5 nf3 nc6 nc3', 'Four Knights Game'],
  ['e4 e5 nf3 nf6', 'Petrov Defense'],
  ['e4 e5 nf3 d6', 'Philidor Defense'],
  ['e4 e5 nf3', "King's Knight Opening"],
  ['e4 e5 f4', "King's Gambit"],
  ['e4 e5 nc3', 'Vienna Game'],
  ['e4 e5 bc4', "Bishop's Opening"],
  ['e4 e5 nf3', 'Open Game'],
  ['e4 e5', 'Open Game (Double King Pawn)'],
  ['e4 c5 nf3', 'Sicilian Defense'],
  ['e4 c5', 'Sicilian Defense'],
  ['e4 e6', 'French Defense'],
  ['e4 c6', 'Caro-Kann Defense'],
  ['e4 d5', 'Scandinavian Defense'],
  ['e4 d6', 'Pirc Defense'],
  ['e4 g6', 'Modern Defense'],
  ['e4 nf6', 'Alekhine Defense'],
  ['e4', "King's Pawn Opening"],
  ['d4 d5 c4', "Queen's Gambit"],
  ['d4 d5 nf3', 'Queen Pawn Game'],
  ['d4 d5', 'Closed Game (Double Queen Pawn)'],
  ['d4 nf6 c4', 'Indian Defense'],
  ['d4 nf6', 'Indian Game'],
  ['d4 f5', 'Dutch Defense'],
  ['d4 d5 bf4', 'London System'],
  ['d4 d5', 'Closed Game'],
  ['d4', "Queen's Pawn Opening"],
  ['nf3 d5 g3', "King's Indian Attack"],
  ['nf3', 'Zukertort Opening'],
  ['c4', 'English Opening'],
  ['f4', "Bird's Opening"],
  ['g3', 'Benko Opening'],
  ['b3', 'Nimzo-Larsen Attack'],
  ['b4', 'Polish Opening'],
];

export function detectOpening(sanHistory: string[]): string | null {
  const line = sanHistory.join(' ').toLowerCase();
  if (!line) return null;
  let best: string | null = null;
  let bestLength = 0;
  for (const [prefix, name] of OPENINGS) {
    if (line === prefix || line.startsWith(prefix + ' ')) {
      const length = prefix.split(' ').length;
      if (length > bestLength) {
        bestLength = length;
        best = name;
      }
    }
  }
  return best;
}
