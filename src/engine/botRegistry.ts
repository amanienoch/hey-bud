import type { EngineId } from './types';

export type BotPersonality = {
  /** How often the bot prefers active, forcing moves. */
  aggression: number;
  /** How strongly the bot values king safety. */
  caution: number;
  /** How willing the bot is to enter strategically complex positions. */
  complexity: number;
  /** Human-readable profile used by Coach and future personality tuning. */
  profile: 'curious' | 'balanced' | 'tactical' | 'positional' | 'precise';
};

export type BotDefinition = {
  id: string;
  level: number;
  name: string;
  rating: number;
  /** Provider currently serving this bot in this release. */
  engine: EngineId;
  /** Planned provider; switches only when that provider is implemented and validated. */
  targetEngine?: EngineId;
  /** Custom-engine search profile. Kept separate from presentation/rating. */
  search: { maxDepth: number; noiseCp: number; blunderChance: number } | null;
  personality: BotPersonality;
  availability: 'available';
};

export const BOT_REGISTRY: readonly BotDefinition[] = [
  { id: 'pip', level: 1, name: 'Pip', rating: 250, engine: 'custom', search: { maxDepth: 1, noiseCp: 180, blunderChance: 0.45 }, personality: { aggression: 0.2, caution: 0.25, complexity: 0.2, profile: 'curious' }, availability: 'available' },
  { id: 'sprout', level: 2, name: 'Sprout', rating: 500, engine: 'custom', search: { maxDepth: 1, noiseCp: 120, blunderChance: 0.3 }, personality: { aggression: 0.25, caution: 0.3, complexity: 0.25, profile: 'curious' }, availability: 'available' },
  { id: 'rocky', level: 3, name: 'Rocky', rating: 800, engine: 'custom', search: { maxDepth: 2, noiseCp: 90, blunderChance: 0.2 }, personality: { aggression: 0.4, caution: 0.35, complexity: 0.3, profile: 'balanced' }, availability: 'available' },
  { id: 'blitz', level: 4, name: 'Blitz', rating: 1100, engine: 'custom', search: { maxDepth: 2, noiseCp: 60, blunderChance: 0.1 }, personality: { aggression: 0.6, caution: 0.35, complexity: 0.45, profile: 'tactical' }, availability: 'available' },
  { id: 'vega', level: 5, name: 'Vega', rating: 1400, engine: 'custom', search: { maxDepth: 3, noiseCp: 35, blunderChance: 0.05 }, personality: { aggression: 0.55, caution: 0.55, complexity: 0.5, profile: 'balanced' }, availability: 'available' },
  { id: 'onyx', level: 6, name: 'Onyx', rating: 1700, engine: 'custom', search: { maxDepth: 3, noiseCp: 15, blunderChance: 0 }, personality: { aggression: 0.45, caution: 0.7, complexity: 0.65, profile: 'positional' }, availability: 'available' },
  { id: 'raptor', level: 7, name: 'Raptor', rating: 2000, engine: 'custom', search: { maxDepth: 3, noiseCp: 5, blunderChance: 0 }, personality: { aggression: 0.65, caution: 0.65, complexity: 0.75, profile: 'tactical' }, availability: 'available' },
  { id: 'maximus', level: 8, name: 'Maximus', rating: 2200, engine: 'custom', targetEngine: 'stockfish-lite', search: { maxDepth: 4, noiseCp: 0, blunderChance: 0 }, personality: { aggression: 0.7, caution: 0.85, complexity: 0.9, profile: 'precise' }, availability: 'available' },
] as const;

export const MAXIMUS_MAXIMUM = {
  id: 'maximus-maximum',
  name: 'Maximus Maximum',
  engine: 'stockfish-full' satisfies EngineId,
  availability: 'optional-download' as const,
  fallback: 'forbidden' as const,
} as const;

export function getBotByLevel(level: number): BotDefinition | undefined {
  return BOT_REGISTRY.find((bot) => bot.level === level);
}
