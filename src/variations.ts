import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js';
import type { PositionInput, UciMove } from './game/core';

export const MAINLINE_ID = 'mainline';
export const VARIATION_SCHEMA_VERSION = 1;

export type VariationLine = {
  id: string;
  parentLineId: string;
  parentPly: number;
  moves: UciMove[];
  createdAt: number;
  name?: string;
};

export type VariationTree = {
  version: typeof VARIATION_SCHEMA_VERSION;
  mainline: UciMove[];
  variations: Record<string, VariationLine>;
};

export type BuiltLine = {
  moves: UciMove[];
  sans: string[];
  fens: string[];
  history: PositionInput;
};

export type VariationMoveResult = {
  tree: VariationTree;
  lineId: string;
  cursor: number;
  created: boolean;
};

export function toUciMove(move: Pick<Move, 'from' | 'to' | 'promotion'>): UciMove {
  return {
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {}),
  };
}

export function createVariationTree(mainline: UciMove[] = []): VariationTree {
  return { version: VARIATION_SCHEMA_VERSION, mainline: [...mainline], variations: {} };
}

function validUciMove(value: unknown): value is UciMove {
  if (!value || typeof value !== 'object') return false;
  const move = value as Partial<UciMove>;
  return (
    typeof move.from === 'string' &&
    /^[a-h][1-8]$/.test(move.from) &&
    typeof move.to === 'string' &&
    /^[a-h][1-8]$/.test(move.to) &&
    (move.promotion === undefined ||
      (typeof move.promotion === 'string' && /^[qrbn]$/.test(move.promotion)))
  );
}

export function normalizeVariationTree(value: unknown, fallbackMainline: UciMove[] = []): VariationTree {
  if (!value || typeof value !== 'object') return createVariationTree(fallbackMainline);
  const raw = value as Partial<VariationTree>;
  const mainline = Array.isArray(raw.mainline) && raw.mainline.every(validUciMove)
    ? raw.mainline.map((move) => ({ ...move }))
    : [...fallbackMainline];
  const variations: Record<string, VariationLine> = {};
  if (raw.variations && typeof raw.variations === 'object') {
    for (const [id, candidate] of Object.entries(raw.variations)) {
      if (!candidate || typeof candidate !== 'object') continue;
      const line = candidate as Partial<VariationLine>;
      const parentPly = line.parentPly;
      if (
        typeof line.id !== 'string' ||
        typeof line.parentLineId !== 'string' ||
        typeof parentPly !== 'number' ||
        !Number.isSafeInteger(parentPly) ||
        parentPly < 0 ||
        !Array.isArray(line.moves) ||
        !line.moves.every(validUciMove)
      ) continue;
      variations[id] = {
        id,
        parentLineId: line.parentLineId,
        parentPly,
        moves: line.moves.map((move) => ({ ...move })),
        createdAt: Number.isFinite(line.createdAt) ? line.createdAt! : Date.now(),
        ...(typeof line.name === 'string' && line.name.trim() ? { name: line.name } : {}),
      };
    }
  }
  return { version: VARIATION_SCHEMA_VERSION, mainline, variations };
}

function lineMoves(tree: VariationTree, lineId: string, seen = new Set<string>()): UciMove[] {
  if (lineId === MAINLINE_ID) return tree.mainline.map((move) => ({ ...move }));
  const line = tree.variations[lineId];
  if (!line || seen.has(lineId)) return [];
  seen.add(lineId);
  const parent = lineMoves(tree, line.parentLineId, seen);
  const prefix = parent.slice(0, Math.min(line.parentPly, parent.length));
  return [...prefix, ...line.moves.map((move) => ({ ...move }))];
}

export function getLineMoves(tree: VariationTree, lineId: string): UciMove[] {
  return lineMoves(tree, lineId);
}

export function buildLine(baseFen: string, tree: VariationTree, lineId: string): BuiltLine {
  const moves = getLineMoves(tree, lineId);
  const board = new Chess(baseFen);
  const fens = [board.fen()];
  const sans: string[] = [];
  for (const move of moves) {
    const played = board.move({ from: move.from, to: move.to, promotion: move.promotion });
    sans.push(played.san);
    fens.push(board.fen());
  }
  return {
    moves,
    sans,
    fens,
    history: { baseFen, moves: moves.map((move) => ({ ...move })) },
  };
}

export function positionForLine(baseFen: string, tree: VariationTree, lineId: string, cursor: number): Chess {
  const line = buildLine(baseFen, tree, lineId);
  const board = new Chess(baseFen);
  for (const move of line.moves.slice(0, Math.max(0, Math.min(cursor, line.moves.length)))) {
    board.move({ from: move.from, to: move.to, promotion: move.promotion });
  }
  return board;
}

function idForVariation(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `variation-${random}`;
}

export function createVariation(
  baseFen: string,
  tree: VariationTree,
  parentLineId: string,
  parentPly: number,
  move: UciMove,
  name?: string,
): VariationMoveResult | null {
  const parentLine = buildLine(baseFen, tree, parentLineId);
  if (parentPly < 0 || parentPly > parentLine.moves.length) return null;
  const board = positionForLine(baseFen, tree, parentLineId, parentPly);
  let played: Move;
  try {
    played = board.move({ from: move.from, to: move.to, promotion: move.promotion });
  } catch {
    return null;
  }
  const id = idForVariation();
  const variation: VariationLine = {
    id,
    parentLineId,
    parentPly,
    moves: [toUciMove(played)],
    createdAt: Date.now(),
    ...(name ? { name } : {}),
  };
  return {
    tree: { ...tree, variations: { ...tree.variations, [id]: variation } },
    lineId: id,
    cursor: parentPly + 1,
    created: true,
  };
}

export function appendVariationMove(
  baseFen: string,
  tree: VariationTree,
  lineId: string,
  cursor: number,
  move: UciMove,
): VariationMoveResult | null {
  const line = buildLine(baseFen, tree, lineId);
  if (lineId === MAINLINE_ID || cursor < line.moves.length) {
    return createVariation(baseFen, tree, lineId, cursor, move);
  }
  const board = positionForLine(baseFen, tree, lineId, cursor);
  let played: Move;
  try {
    played = board.move({ from: move.from, to: move.to, promotion: move.promotion });
  } catch {
    return null;
  }
  const current = tree.variations[lineId];
  if (!current) return null;
  const nextLine: VariationLine = { ...current, moves: [...current.moves, toUciMove(played)] };
  return {
    tree: { ...tree, variations: { ...tree.variations, [lineId]: nextLine } },
    lineId,
    cursor: cursor + 1,
    created: false,
  };
}

export function childVariations(tree: VariationTree, parentLineId: string, parentPly?: number): VariationLine[] {
  return Object.values(tree.variations)
    .filter((line) => line.parentLineId === parentLineId && (parentPly === undefined || line.parentPly === parentPly))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function fingerprintForGame(baseFen: string, moves: UciMove[]): string {
  const input = `${baseFen}|${moves.map((move) => `${move.from}${move.to}${move.promotion ?? ''}`).join(',')}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function legalMovesAt(baseFen: string, tree: VariationTree, lineId: string, cursor: number, square: Square) {
  return positionForLine(baseFen, tree, lineId, cursor).moves({ square, verbose: true });
}

export function isPromotionAt(baseFen: string, tree: VariationTree, lineId: string, cursor: number, from: Square, to: Square): boolean {
  return legalMovesAt(baseFen, tree, lineId, cursor, from).some((move) => move.to === to && Boolean(move.promotion));
}

export function asPieceSymbol(value: string | undefined): PieceSymbol | undefined {
  return value === 'q' || value === 'r' || value === 'b' || value === 'n' ? value : undefined;
}
