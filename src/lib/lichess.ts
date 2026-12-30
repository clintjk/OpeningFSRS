import { Chess } from 'chess.js';
import type { Side } from '../types';

export interface ParsedStudyLine {
  name: string;
  moves: string[];
  movesText: string;
  introNote?: string;
  positionNotes: Record<string, string>; // key: fen4
}

export interface ParsedStudy {
  title: string;
  side: Side;
  lines: ParsedStudyLine[];
  skippedChapters: string[];
}

const MAX_LINES_PER_CHAPTER = 40;
const MAX_TOTAL_LINES = 200;

export function extractLichessStudyId(input: string): string | null {
  const trimmed = input.trim();
  // Direct 8-char alphanumeric study ID
  if (/^[A-Za-z0-9]{8}$/.test(trimmed)) return trimmed;
  // Standard study URL: https://lichess.org/study/abcdefgh or /study/abcdefgh/chapterId
  const match = trimmed.match(/lichess\.org\/study\/([A-Za-z0-9]{8})/i);
  return match ? match[1] : null;
}

function stripPgnAnnotations(comment: string): string {
  return comment
    .replace(/\[%[a-zA-Z_]+\s+[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function fen4(g: Chess): string {
  return g.fen().split(' ').slice(0, 4).join(' ');
}

interface Branch {
  name: string;
  moves: string[];
  introNote?: string;
  positionNotes: Record<string, string>;
  hasOwnMove: boolean;
  lastFen4: string;
}

interface PgnToken {
  type: 'open' | 'close' | 'comment' | 'move';
  value: string;
}

function tokenizeMoveText(raw: string): PgnToken[] {
  const tokens: PgnToken[] = [];
  let i = 0;
  const n = raw.length;

  while (i < n) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '{') {
      const end = raw.indexOf('}', i + 1);
      const text = end === -1 ? raw.slice(i + 1) : raw.slice(i + 1, end);
      const cleaned = stripPgnAnnotations(text);
      if (cleaned) tokens.push({ type: 'comment', value: cleaned });
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = raw.indexOf('\n', i + 1);
      const text = end === -1 ? raw.slice(i + 1) : raw.slice(i + 1, end);
      const cleaned = stripPgnAnnotations(text);
      if (cleaned) tokens.push({ type: 'comment', value: cleaned });
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'open', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'close', value: ')' });
      i++;
      continue;
    }

    let j = i;
    while (j < n && !/[\s{}();]/.test(raw[j])) j++;
    const word = raw.slice(i, j);
    i = j;

    // Skip move numbers, NAGs, and game results
    if (/^\d+\.+$/.test(word) || /^\.{2,}$/.test(word) || /^\$\d+$/.test(word)) continue;
    if (word === '1-0' || word === '0-1' || word === '1/2-1/2' || word === '*') continue;

    // Strip trailing !/? annotations attached to a SAN token
    const cleanSan = word.replace(/[!?]+$/g, '');
    if (cleanSan) {
      tokens.push({ type: 'move', value: cleanSan });
    }
  }

  return tokens;
}

function splitPgnGames(pgn: string): Array<{ headers: Record<string, string>; moveText: string }> {
  const normalized = pgn.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const games: Array<{ headers: Record<string, string>; moveText: string }> = [];
  // Split at each [Event "..."] header line at start of game
  const blocks = normalized.split(/(?=^\[Event\s+")/m).map((b) => b.trim()).filter(Boolean);

  for (const block of blocks) {
    const headers: Record<string, string> = {};
    const lines = block.split('\n');
    let bodyStart = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const match = line.match(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]$/);
      if (match) {
        headers[match[1]] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        bodyStart = i + 1;
      } else if (line === '') {
        bodyStart = i + 1;
        break;
      } else {
        bodyStart = i;
        break;
      }
    }

    const moveText = lines.slice(bodyStart).join('\n').trim();
    if (moveText || Object.keys(headers).length > 0) {
      games.push({ headers, moveText });
    }
  }

  return games;
}

function parseChapterLines(
  chapterName: string,
  moveText: string,
  includeVariations: boolean,
): ParsedStudyLine[] {
  const tokens = tokenizeMoveText(moveText);
  if (!tokens.length) return [];

  const startFen = fen4(new Chess());
  const mainBranch: Branch = {
    name: chapterName,
    moves: [],
    positionNotes: {},
    hasOwnMove: false,
    lastFen4: startFen,
  };

  const stack: Array<{ branch: Branch; prevState?: Branch }> = [{ branch: mainBranch }];
  const completed: ParsedStudyLine[] = [];
  let lineCount = 0;
  let lastValidSan = '';

  const commitBranch = (b: Branch) => {
    if (!b.moves.length || lineCount >= MAX_LINES_PER_CHAPTER) return;
    lineCount++;
    completed.push({
      name: b.name,
      moves: b.moves,
      movesText: b.moves.join(' '),
      introNote: b.introNote,
      positionNotes: b.positionNotes,
    });
  };

  for (const tok of tokens) {
    const top = stack[stack.length - 1];
    if (tok.type === 'comment') {
      if (!top.branch.moves.length) {
        top.branch.introNote = top.branch.introNote
          ? `${top.branch.introNote} ${tok.value}`
          : tok.value;
      } else {
        const existing = top.branch.positionNotes[top.branch.lastFen4];
        top.branch.positionNotes[top.branch.lastFen4] = existing
          ? `${existing} ${tok.value}`
          : tok.value;
      }
      continue;
    }

    if (tok.type === 'open') {
      if (!includeVariations || lineCount >= MAX_LINES_PER_CHAPTER) {
        stack.push({
          branch: { name: '', moves: [], positionNotes: {}, hasOwnMove: false, lastFen4: '' },
        });
        continue;
      }
      // PGN variations branch from BEFORE the last played move on the parent branch
      const prefixMoves = top.branch.moves.slice(0, -1);
      const forkName = top.branch.moves.length
        ? `${chapterName} (var.)`
        : chapterName;
      const g = new Chess();
      for (const m of prefixMoves) g.move(m);
      const clonedNotes = { ...top.branch.positionNotes };
      if (top.branch.lastFen4) delete clonedNotes[top.branch.lastFen4];
      stack.push({
        branch: {
          name: forkName,
          moves: prefixMoves,
          positionNotes: clonedNotes,
          hasOwnMove: false,
          lastFen4: fen4(g),
        },
        prevState: top.branch,
      });
      continue;
    }

    if (tok.type === 'close') {
      if (stack.length <= 1) continue;
      const popped = stack.pop()!;
      if (includeVariations && popped.branch.hasOwnMove && popped.branch.name) {
        // Give variations a crisp move-based label if possible
        const parentLen = popped.prevState ? Math.max(0, popped.prevState.moves.length - 1) : 0;
        const firstVarMove = popped.branch.moves[parentLen];
        if (firstVarMove) {
          const moveNum = Math.floor(parentLen / 2) + 1;
          const dots = parentLen % 2 === 0 ? '.' : '...';
          popped.branch.name = `${chapterName} (${moveNum}${dots}${firstVarMove})`;
        }
        commitBranch(popped.branch);
      }
      continue;
    }

    // Move token
    if (stack.length > 1 && !top.branch.name) continue; // skipped variation
    const g = new Chess();
    let ok = true;
    for (const prev of top.branch.moves) {
      try {
        g.move(prev);
      } catch {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    try {
      const m = g.move(tok.value);
      if (m) {
        top.branch.moves.push(m.san);
        top.branch.hasOwnMove = true;
        top.branch.lastFen4 = fen4(g);
        lastValidSan = m.san;
      }
    } catch {
      // Ignore unrecognized token (keep last valid state)
      void lastValidSan;
    }
  }

  // Commit main line first so primary chapter moves take priority on conflicts
  const ordered: ParsedStudyLine[] = [];
  if (mainBranch.moves.length) {
    ordered.push({
      name: mainBranch.name,
      moves: mainBranch.moves,
      movesText: mainBranch.moves.join(' '),
      introNote: mainBranch.introNote,
      positionNotes: mainBranch.positionNotes,
    });
  }
  for (const l of completed) {
    ordered.push(l);
  }
  return ordered;
}

export function parseStudyPgn(
  pgn: string,
  options: { overrideTitle?: string; overrideSide?: Side; includeVariations?: boolean } = {},
): ParsedStudy {
  const games = splitPgnGames(pgn);
  if (!games.length) {
    throw new Error('No games or chapters found in that PGN.');
  }

  // Derive study title from first Event header ("Study Name: Chapter Name")
  const firstEvent = games[0].headers.Event || 'Imported Study';
  const eventPrefix = firstEvent.includes(':') ? firstEvent.split(':')[0].trim() : '';
  const detectedTitle = options.overrideTitle?.trim() || eventPrefix || firstEvent;

  // Detect orientation from [Orientation "black"|"white"] tag if present
  let detectedSide: Side = 'w';
  if (options.overrideSide) {
    detectedSide = options.overrideSide;
  } else {
    const orient = games.find((g) => g.headers.Orientation)?.headers.Orientation?.toLowerCase();
    if (orient === 'black') detectedSide = 'b';
  }

  const allLines: ParsedStudyLine[] = [];
  const skippedChapters: string[] = [];
  const includeVariations = options.includeVariations ?? true;

  for (let i = 0; i < games.length; i++) {
    if (allLines.length >= MAX_TOTAL_LINES) {
      skippedChapters.push(`Remaining chapters skipped (limit ${MAX_TOTAL_LINES} lines).`);
      break;
    }
    const { headers, moveText } = games[i];
    const rawEvent = headers.Event || `Chapter ${i + 1}`;
    const chapterName =
      eventPrefix && rawEvent.startsWith(`${eventPrefix}:`)
        ? rawEvent.slice(eventPrefix.length + 1).trim() || rawEvent
        : rawEvent;

    if (headers.FEN && headers.SetUp === '1') {
      const startFenPrefix = new Chess().fen().split(' ').slice(0, 4).join(' ');
      const chapterFenPrefix = headers.FEN.split(' ').slice(0, 4).join(' ');
      if (chapterFenPrefix !== startFenPrefix) {
        skippedChapters.push(`${chapterName} (starts from custom FEN)`);
        continue;
      }
    }

    const parsed = parseChapterLines(chapterName, moveText, includeVariations);
    if (!parsed.length) {
      skippedChapters.push(`${chapterName} (no moves found)`);
      continue;
    }
    for (const line of parsed) {
      if (allLines.length < MAX_TOTAL_LINES) {
        allLines.push(line);
      }
    }
  }

  if (!allLines.length) {
    throw new Error(
      skippedChapters.length
        ? `No playable standard-start lines found. Skipped: ${skippedChapters.slice(0, 3).join(', ')}`
        : 'No playable lines found in that PGN.',
    );
  }

  return {
    title: detectedTitle,
    side: detectedSide,
    lines: allLines,
    skippedChapters,
  };
}

export async function fetchLichessStudy(
  input: string,
  options: { overrideTitle?: string; overrideSide?: Side; includeVariations?: boolean } = {},
): Promise<ParsedStudy> {
  const id = extractLichessStudyId(input);
  if (!id) {
    throw new Error('Paste a valid Lichess study URL (e.g. https://lichess.org/study/abcdefgh) or 8-character study ID.');
  }

  const url = `https://lichess.org/api/study/${id}.pgn?comments=true&variations=${options.includeVariations === false ? 'false' : 'true'}&clocks=false&evals=false`;
  let resp: Response;
  try {
    resp = await fetch(url, {
      headers: { Accept: 'application/x-chess-pgn, text/plain;q=0.9, */*;q=0.8' },
    });
  } catch {
    throw new Error('Could not reach Lichess. Check your internet connection or export the study as PGN and paste it below.');
  }

  if (resp.status === 404) {
    throw new Error('Study not found. Make sure it exists and is Public or Unlisted (not Private).');
  }
  if (!resp.ok) {
    throw new Error(`Lichess returned HTTP ${resp.status}. You can export the study as PGN and paste it below instead.`);
  }

  const pgn = await resp.text();
  return parseStudyPgn(pgn, options);
}
