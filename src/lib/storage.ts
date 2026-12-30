import type { BoardPalette, PersistedData, Settings, Side, ThemeMode } from '../types';
import { migrateLegacyCards } from './fsrs';

const STORAGE_KEY = 'caro1';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  board: 'blue',
  coords: true,
  eval: true,
  retention: 0.9,
  sound: true,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function parseTheme(v: unknown): ThemeMode {
  return v === 'light' || v === 'dark' ? v : 'system';
}

function parseBoard(v: unknown): BoardPalette {
  return v === 'green' || v === 'brown' ? v : 'blue';
}

function parseRetention(v: unknown): number {
  const n = Number(v);
  return n === 0.85 || n === 0.9 || n === 0.95 ? n : 0.9;
}

function parseStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function parseStringRecord(v: unknown): Record<string, string> {
  if (!isPlainObject(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string') out[k] = val;
  }
  return out;
}

function parseStringArrayRecord(v: unknown): Record<string, string[]> {
  if (!isPlainObject(v)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = parseStringArray(val);
  }
  return out;
}

export function sanitizePersistedData(raw: unknown): PersistedData | null {
  if (!isPlainObject(raw)) return null;
  if (!isPlainObject(raw.c)) return null;

  const rawSettings = isPlainObject(raw.settings) ? raw.settings : {};
  const legacyMute = typeof raw.mute === 'boolean' ? raw.mute : false;

  const linesRaw = isPlainObject(raw.lines) ? parseStringArrayRecord(raw.lines) : {};
  if (!raw.lines) {
    if (Array.isArray(raw.own)) linesRaw.caro = parseStringArray(raw.own);
    if (Array.isArray(raw.ownW)) linesRaw.london = parseStringArray(raw.ownW);
  }

  const custom: Array<{ id: string; name: string; side: Side }> = [];
  if (Array.isArray(raw.custom)) {
    for (const item of raw.custom) {
      if (
        isPlainObject(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        (item.side === 'w' || item.side === 'b')
      ) {
        custom.push({ id: item.id, name: item.name, side: item.side });
      }
    }
  }

  return {
    c: migrateLegacyCards(raw.c),
    settings: {
      theme: parseTheme(rawSettings.theme),
      board: parseBoard(rawSettings.board),
      coords: typeof rawSettings.coords === 'boolean' ? rawSettings.coords : true,
      eval: typeof rawSettings.eval === 'boolean' ? rawSettings.eval : true,
      retention: parseRetention(rawSettings.retention),
      sound: typeof rawSettings.sound === 'boolean' ? rawSettings.sound : !legacyMute,
    },
    lines: linesRaw,
    custom,
    off: parseStringArray(raw.off),
    offR: parseStringArray(raw.offR),
    hidden: parseStringArrayRecord(raw.hidden),
    names: parseStringRecord(raw.names),
    lineNotes: parseStringRecord(raw.lineNotes),
    posNotes: parseStringRecord(raw.posNotes),
  };
}

export function loadData(): PersistedData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = sanitizePersistedData(JSON.parse(raw));
      if (parsed) return parsed;
    }
  } catch {
    // Fall back to fresh data if localStorage is unavailable or corrupt.
  }
  return {
    c: {},
    settings: { ...DEFAULT_SETTINGS },
    lines: {},
    custom: [],
    off: [],
    offR: [],
    hidden: {},
    names: {},
    lineNotes: {},
    posNotes: {},
  };
}

export function saveData(data: PersistedData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage quota full or blocked; keep running in memory.
  }
}

export function parseBackup(text: string): { ok: true; data: PersistedData } | { ok: false; error: string } {
  if (!text.trim()) return { ok: false, error: 'Paste a backup JSON string first.' };
  try {
    const parsed = JSON.parse(text);
    const data = sanitizePersistedData(parsed);
    if (!data) return { ok: false, error: 'Backup is missing a valid progress object.' };
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'That text isn’t valid JSON.' };
  }
}
