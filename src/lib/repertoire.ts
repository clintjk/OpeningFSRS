import { Chess } from 'chess.js';
import type {
  CompiledCardRef,
  CompiledDeck,
  CompiledLine,
  DueItem,
  ExploreMatch,
  Opening,
  PersistedData,
  StoredCard,
} from '../types';
import { isDue } from './fsrs';

export function fen4(game: Chess): string {
  return game.fen().split(' ').slice(0, 4).join(' ');
}

export function keyOf(opening: Opening, game: Chess): string {
  return `${opening.id}|${fen4(game)}`;
}

/**
 * Normalizes pasted move text or PGN by removing comments, variations,
 * move numbers (including 1...), result markers, and NAG annotations.
 */
export function cleanMoves(input: string): string {
  let text = input.replace(/\{[^}]*\}/g, ' ');
  // Strip nested parenthetical variations safely.
  let prev = '';
  while (prev !== text) {
    prev = text;
    text = text.replace(/\([^()]*\)/g, ' ');
  }
  return text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\b\d+\.+/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/(^|\s)(1-0|0-1|1\/2-1\/2|\*)(?=\s|$)/g, ' ')
    .replace(/[!?]+/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function validateSingleLine(
  opening: Opening,
  moveText: string,
  existingAnswers: Record<string, string>,
): { ok: true; moves: string[]; found: Record<string, string>; cards: CompiledCardRef[] } | { ok: false; reason: string } {
  const cleaned = cleanMoves(moveText);
  if (!cleaned) return { ok: false, reason: 'No moves found.' };

  const tokens = cleaned.split(' ');
  const g = new Chess();
  const me = opening.side === 'w' ? 0 : 1;
  const found: Record<string, string> = {};
  const cards: CompiledCardRef[] = [];

  const canonicalMoves: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const posKey = keyOf(opening, g);
    let move;
    try {
      move = g.move(token);
    } catch {
      move = null;
    }
    if (!move) {
      const moveNum = Math.floor(i / 2) + 1;
      const sideLabel = i % 2 === 0 ? '' : '...';
      return { ok: false, reason: `Illegal or unrecognized move “${token}” at ${moveNum}.${sideLabel}.` };
    }
    canonicalMoves.push(move.san);
    if (i % 2 === me) {
      const existing = existingAnswers[posKey] ?? found[posKey];
      if (existing && existing !== move.san) {
        const moveNum = Math.floor(i / 2) + 1;
        return {
          ok: false,
          reason: `Move ${moveNum}. “${move.san}” conflicts with your existing reply “${existing}” in the same position.`,
        };
      }
      if (!found[posKey]) {
        cards.push({ key: posKey, ply: i });
      }
      found[posKey] = move.san;
    }
  }

  return { ok: true, moves: canonicalMoves, found, cards };
}

export function compileOpening(opening: Opening, data: PersistedData): CompiledDeck {
  const hiddenSet = new Set(data.hidden[opening.id] ?? []);
  const customLines = data.lines[opening.id] ?? [];
  const candidates = [
    ...opening.lines.filter((l) => !hiddenSet.has(l.moves)),
    ...customLines.map((moves) => ({
      name: data.names[moves] || 'Your line',
      weight: 5,
      moves,
      note: data.lineNotes?.[moves],
    })),
  ];

  const answers: Record<string, string> = {};
  const lines: CompiledLine[] = [];
  const rejected: Array<{ name: string; moves: string; reason: string }> = [];

  for (const def of candidates) {
    const res = validateSingleLine(opening, def.moves, answers);
    if (!res.ok) {
      rejected.push({ name: def.name, moves: def.moves, reason: res.reason });
      continue;
    }
    Object.assign(answers, res.found);
    lines.push({
      opening,
      name: def.name,
      weight: def.weight,
      moves: res.moves,
      cards: res.cards,
      note: def.note,
    });
  }

  return { opening, lines, answers, rejected };
}

export function learnedCount(keys: string[], cards: Record<string, StoredCard>): number {
  return keys.filter((k) => cards[k]?.ok).length;
}

export function pctOf(keys: string[], cards: Record<string, StoredCard>): number {
  if (!keys.length) return 0;
  return Math.round((100 * learnedCount(keys, cards)) / keys.length);
}

export function dueItems(
  decks: CompiledDeck[],
  cards: Record<string, StoredCard>,
  now = Date.now(),
): DueItem[] {
  const seen = new Set<string>();
  const items: DueItem[] = [];
  for (const deck of decks) {
    for (const line of deck.lines) {
      for (const ref of line.cards) {
        const card = cards[ref.key];
        if (card && isDue(card, now) && !seen.has(ref.key)) {
          seen.add(ref.key);
          items.push({ line, ply: ref.ply, key: ref.key });
        }
      }
    }
  }
  return items.sort((a, b) => (cards[a.key]?.due ?? 0) - (cards[b.key]?.due ?? 0));
}

export function buildTranspositionIndex(deck: CompiledDeck): Map<string, Array<{ name: string; next?: string }>> {
  const map = new Map<string, Array<{ name: string; next?: string }>>();
  for (const line of deck.lines) {
    const g = new Chess();
    for (let i = 0; i <= line.moves.length; i++) {
      const k = fen4(g);
      const list = map.get(k) ?? [];
      list.push({ name: line.name, next: line.moves[i] });
      map.set(k, list);
      if (line.moves[i]) {
        g.move(line.moves[i]);
      }
    }
  }
  return map;
}

export function findExploreMatch(
  deck: CompiledDeck,
  index: Map<string, Array<{ name: string; next?: string }>>,
  history: string[],
): ExploreMatch | null {
  if (!history.length) return null;
  const g = new Chess();
  let matchedEntries: Array<{ name: string; next?: string }> | null = null;
  let matchedAt = 0;
  let matchedFen = '';

  history.forEach((san, i) => {
    g.move(san);
    const k = fen4(g);
    const entries = index.get(k);
    if (entries) {
      matchedEntries = entries;
      matchedAt = i + 1;
      matchedFen = g.fen();
    }
  });

  if (!matchedEntries) return null;
  const entries = matchedEntries as Array<{ name: string; next?: string }>;
  const isCurrent = matchedAt === history.length;
  const turnAtMatch = matchedFen.split(' ')[1] as 'w' | 'b';
  const isYourTurn = deck.opening.side === turnAtMatch;
  const names = [...new Set(entries.map((e) => e.name))];
  const nextMoves = [...new Set(entries.map((e) => e.next).filter((m): m is string => Boolean(m)))];

  return {
    opening: deck.opening,
    names,
    nextMoves,
    isCurrent,
    isYourTurn,
    lastMatchedMoves: history.slice(0, matchedAt),
    isEndOfLine: nextMoves.length === 0,
  };
}

export function pickWeightedLine(decks: CompiledDeck[], cards: Record<string, StoredCard>): CompiledLine | null {
  const candidates = decks.flatMap((d) => d.lines);
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestScore = -1;
  for (const line of candidates) {
    const dueCount = line.cards.filter((c) => isDue(cards[c.key])).length;
    const score = line.weight * (0.1 + dueCount) * Math.random();
    if (score > bestScore) {
      bestScore = score;
      best = line;
    }
  }
  return best;
}

export function tryMoveVerbose(fen: string, san: string): { from: string; to: string; san: string } | null {
  try {
    const g = new Chess(fen);
    const m = g.move(san);
    return m ? { from: m.from, to: m.to, san: m.san } : null;
  } catch {
    return null;
  }
}

export function formatMoveHistory(moves: string[]): Array<{ moveNumber: number; white: string; black?: string; wIdx: number; bIdx?: number }> {
  const pairs: Array<{ moveNumber: number; white: string; black?: string; wIdx: number; bIdx?: number }> = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      moveNumber: i / 2 + 1,
      white: moves[i],
      black: moves[i + 1],
      wIdx: i,
      bIdx: i + 1 < moves.length ? i + 1 : undefined,
    });
  }
  return pairs;
}
