import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STARTER_OPENINGS } from '../src/data/openings.ts';
import type {
  BoardPalette,
  Opening,
  OpeningLineDef,
  OpeningSource,
  Settings,
  Side,
  StoredCard,
  ThemeMode,
  UserProfile,
  UserProgress,
  UserRole,
} from '../src/types.ts';

interface UserRecord extends UserProfile {
  passwordHash: string;
}

interface SessionRecord {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

interface StoreFile {
  version: number;
  seeded: boolean;
  openings: Opening[];
  users: UserRecord[];
  sessions: SessionRecord[];
  progress: Record<string, UserProgress>;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const expected = Buffer.from(hex, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function sanitizeOpeningId(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

export function sanitizeSettings(raw: unknown, fallback: Settings = DEFAULT_SETTINGS): Settings {
  const src = isPlainObject(raw) ? raw : {};
  const theme: ThemeMode = src.theme === 'light' || src.theme === 'dark' ? src.theme : src.theme === 'system' ? 'system' : fallback.theme;
  const board: BoardPalette = src.board === 'green' || src.board === 'brown' ? src.board : src.board === 'blue' ? 'blue' : fallback.board;
  const r = Number(src.retention);
  const retention = r === 0.85 || r === 0.9 || r === 0.95 ? r : fallback.retention;
  return {
    theme,
    board,
    coords: typeof src.coords === 'boolean' ? src.coords : fallback.coords,
    eval: typeof src.eval === 'boolean' ? src.eval : fallback.eval,
    retention,
    sound: typeof src.sound === 'boolean' ? src.sound : fallback.sound,
  };
}

export function sanitizeCards(raw: unknown): Record<string, StoredCard> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, StoredCard> = {};
  const entries = Object.entries(raw).slice(0, 10000);
  for (const [k, v] of entries) {
    if (UNSAFE_KEYS.has(k) || !k || k.length > 220 || !isPlainObject(v)) continue;
    const due = Number(v.due);
    const stability = Number(v.stability);
    const difficulty = Number(v.difficulty);
    const scheduled_days = Number(v.scheduled_days);
    const learning_steps = Number(v.learning_steps);
    const reps = Number(v.reps);
    const lapses = Number(v.lapses);
    const state = Number(v.state);
    if (!Number.isFinite(due) || !Number.isFinite(state)) continue;
    out[k] = {
      due,
      stability: Number.isFinite(stability) ? stability : 0,
      difficulty: Number.isFinite(difficulty) ? difficulty : 0,
      scheduled_days: Number.isFinite(scheduled_days) ? scheduled_days : 0,
      learning_steps: Number.isFinite(learning_steps) ? learning_steps : 0,
      reps: Number.isFinite(reps) ? reps : 0,
      lapses: Number.isFinite(lapses) ? lapses : 0,
      state: state >= 0 && state <= 3 ? state : 0,
      last_review: typeof v.last_review === 'number' && Number.isFinite(v.last_review) ? v.last_review : undefined,
      ok: Boolean(v.ok),
    };
  }
  return out;
}

export function sanitizeStringArray(raw: unknown, maxItems = 500): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 100 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function sanitizeLineDef(raw: unknown): OpeningLineDef | null {
  if (!isPlainObject(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 140) : '';
  const moves = typeof raw.moves === 'string' ? raw.moves.trim().replace(/\s+/g, ' ').slice(0, 1200) : '';
  if (!name || !moves) return null;
  const weightRaw = Number(raw.weight);
  const weight = Number.isFinite(weightRaw) && weightRaw > 0 ? Math.min(100, weightRaw) : 5;
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim().slice(0, 2000) : undefined;
  return { name, weight, moves, ...(note ? { note } : {}) };
}

export function sanitizePosNotes(raw: unknown, openingId: string): Record<string, string> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, string> = {};
  const prefix = `${openingId}|`;
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(raw)) {
    if (count >= 2000 || UNSAFE_KEYS.has(rawKey) || typeof rawVal !== 'string') continue;
    const text = rawVal.trim().slice(0, 2000);
    if (!text) continue;
    const key = rawKey.includes('|') ? (rawKey.startsWith(prefix) ? rawKey : '') : `${prefix}${rawKey}`;
    if (!key || key.length > 220) continue;
    out[key] = text;
    count++;
  }
  return out;
}

export function sanitizeSource(raw: unknown): OpeningSource {
  return raw === 'starter' || raw === 'lichess' ? raw : 'custom';
}

export function defaultUserProgress(): UserProgress {
  return {
    c: {},
    settings: { ...DEFAULT_SETTINGS },
    off: [],
    offR: [],
  };
}

function buildStarterRecords(now = Date.now()): Opening[] {
  return STARTER_OPENINGS.map((o) => ({
    id: o.id,
    name: o.name,
    side: o.side,
    lines: o.lines.map((l) => ({ ...l })),
    source: 'starter' as const,
    posNotes: {},
    updatedAt: now,
  }));
}

function toPublicUser(u: UserRecord): UserProfile {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    createdAt: u.createdAt,
  };
}

export class AppStore {
  readonly filePath: string;
  private state: StoreFile;

  constructor(dataDir?: string) {
    const dir = path.resolve(dataDir || process.env.DATA_DIR || 'data');
    fs.mkdirSync(dir, { recursive: true });
    this.filePath = path.join(dir, 'store.json');
    this.state = this.load();
    this.syncEnvAdmin();
  }

  private load(): StoreFile {
    let loaded: Partial<StoreFile> | null = null;
    if (fs.existsSync(this.filePath)) {
      try {
        loaded = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<StoreFile>;
      } catch {
        // Keep a timestamped backup of a corrupt store file instead of silently losing it.
        try {
          fs.copyFileSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
        } catch {
          // Ignore backup write failure.
        }
      }
    }

    const now = Date.now();
    const seeded = Boolean(loaded?.seeded);
    const state: StoreFile = {
      version: 1,
      seeded: true,
      openings: seeded && Array.isArray(loaded?.openings) ? loaded.openings : buildStarterRecords(now),
      users: Array.isArray(loaded?.users) ? loaded.users : [],
      sessions: Array.isArray(loaded?.sessions)
        ? loaded.sessions.filter((s) => s && typeof s.tokenHash === 'string' && s.expiresAt > now)
        : [],
      progress: isPlainObject(loaded?.progress) ? (loaded.progress as Record<string, UserProgress>) : {},
    };

    if (!seeded) {
      this.persist(state);
    }
    return state;
  }

  private persist(next: StoreFile = this.state): void {
    const now = Date.now();
    next.sessions = next.sessions.filter((s) => s.expiresAt > now);
    const tmp = `${this.filePath}.${process.pid}.${now}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  private syncEnvAdmin(): void {
    const envEmail = process.env.ADMIN_EMAIL?.trim();
    const envPassword = process.env.ADMIN_PASSWORD?.trim();
    if (!envEmail || !envPassword) return;
    const email = normalizeEmail(envEmail);
    const existing = this.state.users.find((u) => u.email === email);
    if (existing) {
      let changed = false;
      if (existing.role !== 'admin') {
        existing.role = 'admin';
        changed = true;
      }
      if (!verifyPassword(envPassword, existing.passwordHash)) {
        existing.passwordHash = hashPassword(envPassword);
        changed = true;
      }
      if (changed) this.persist();
      return;
    }

    const id = `usr_${crypto.randomUUID()}`;
    this.state.users.push({
      id,
      name: process.env.ADMIN_NAME?.trim().slice(0, 80) || 'Admin',
      email,
      role: 'admin',
      passwordHash: hashPassword(envPassword),
      createdAt: Date.now(),
    });
    this.state.progress[id] = defaultUserProgress();
    this.persist();
  }

  isSetupRequired(): boolean {
    const envConfigured = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
    return !envConfigured && this.state.users.length === 0;
  }

  isSignupAllowed(): boolean {
    return process.env.ALLOW_SIGNUP !== 'false';
  }

  listOpenings(): Opening[] {
    return this.state.openings;
  }

  getOpening(id: string): Opening | undefined {
    return this.state.openings.find((o) => o.id === id);
  }

  createOpening(input: {
    id?: string;
    name: string;
    side: Side;
    lines: OpeningLineDef[];
    posNotes?: Record<string, string>;
    source?: OpeningSource;
  }): Opening {
    let id = input.id ? sanitizeOpeningId(input.id) : '';
    if (!id || this.state.openings.some((o) => o.id === id)) {
      id = `op_${crypto.randomBytes(6).toString('hex')}`;
    }
    const opening: Opening = {
      id,
      name: input.name.trim().slice(0, 120),
      side: input.side === 'b' ? 'b' : 'w',
      lines: input.lines,
      posNotes: sanitizePosNotes(input.posNotes ?? {}, id),
      source: sanitizeSource(input.source),
      updatedAt: Date.now(),
    };
    this.state.openings.push(opening);
    this.persist();
    return opening;
  }

  updateOpening(
    id: string,
    patch: {
      name?: string;
      side?: Side;
      lines?: OpeningLineDef[];
      posNotes?: Record<string, string>;
    },
  ): Opening | null {
    const idx = this.state.openings.findIndex((o) => o.id === id);
    if (idx === -1) return null;
    const prev = this.state.openings[idx];
    const next: Opening = {
      ...prev,
      name: patch.name !== undefined ? patch.name.trim().slice(0, 120) : prev.name,
      side: patch.side === 'w' || patch.side === 'b' ? patch.side : prev.side,
      lines: patch.lines !== undefined ? patch.lines : prev.lines,
      posNotes: patch.posNotes !== undefined ? sanitizePosNotes(patch.posNotes, id) : prev.posNotes ?? {},
      updatedAt: Date.now(),
    };
    this.state.openings[idx] = next;
    this.persist();
    return next;
  }

  deleteOpening(id: string): boolean {
    const idx = this.state.openings.findIndex((o) => o.id === id);
    if (idx === -1) return false;
    this.state.openings.splice(idx, 1);

    // Clean up deleted opening ID from users' queue toggles and card progress.
    const cardPrefix = `${id}|`;
    for (const progress of Object.values(this.state.progress)) {
      progress.off = progress.off.filter((x) => x !== id);
      progress.offR = progress.offR.filter((x) => x !== id);
      for (const k of Object.keys(progress.c)) {
        if (k.startsWith(cardPrefix)) delete progress.c[k];
      }
    }
    this.persist();
    return true;
  }

  restoreDefaultOpenings(): { added: number; openings: Opening[] } {
    const existingIds = new Set(this.state.openings.map((o) => o.id));
    let added = 0;
    const now = Date.now();
    for (const def of STARTER_OPENINGS) {
      if (existingIds.has(def.id)) continue;
      this.state.openings.push({
        id: def.id,
        name: def.name,
        side: def.side,
        lines: def.lines.map((l) => ({ ...l })),
        source: 'starter',
        posNotes: {},
        updatedAt: now,
      });
      added++;
    }
    if (added > 0) this.persist();
    return { added, openings: this.state.openings };
  }

  createUser(input: { name: string; email: string; password: string; role: UserRole }): { ok: true; user: UserProfile } | { ok: false; error: string } {
    const email = normalizeEmail(input.email);
    const name = input.name.trim().slice(0, 80);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, error: 'Enter a valid email address.' };
    }
    if (name.length < 1) {
      return { ok: false, error: 'Enter a display name.' };
    }
    if (input.password.length < 8) {
      return { ok: false, error: 'Password must be at least 8 characters.' };
    }
    if (this.state.users.some((u) => u.email === email)) {
      return { ok: false, error: 'An account with that email already exists.' };
    }
    const id = `usr_${crypto.randomUUID()}`;
    const record: UserRecord = {
      id,
      name,
      email,
      role: input.role,
      passwordHash: hashPassword(input.password),
      createdAt: Date.now(),
    };
    this.state.users.push(record);
    this.state.progress[id] = defaultUserProgress();
    this.persist();
    return { ok: true, user: toPublicUser(record) };
  }

  authenticateUser(emailRaw: string, password: string): UserProfile | null {
    const email = normalizeEmail(emailRaw);
    const user = this.state.users.find((u) => u.email === email);
    if (!user) return null;
    if (!verifyPassword(password, user.passwordHash)) return null;
    return toPublicUser(user);
  }

  createSession(userId: string): string {
    const token = crypto.randomBytes(32).toString('base64url');
    this.state.sessions.push({
      tokenHash: hashToken(token),
      userId,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    this.persist();
    return token;
  }

  getUserByToken(token: string): UserProfile | null {
    const hash = hashToken(token);
    const now = Date.now();
    const session = this.state.sessions.find((s) => s.tokenHash === hash && s.expiresAt > now);
    if (!session) return null;
    const user = this.state.users.find((u) => u.id === session.userId);
    return user ? toPublicUser(user) : null;
  }

  revokeToken(token: string): void {
    const hash = hashToken(token);
    const prevLen = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => s.tokenHash !== hash);
    if (this.state.sessions.length !== prevLen) this.persist();
  }

  getUserProgress(userId: string): UserProgress {
    const existing = this.state.progress[userId];
    if (!existing) {
      return defaultUserProgress();
    }
    return {
      c: sanitizeCards(existing.c),
      settings: sanitizeSettings(existing.settings),
      off: sanitizeStringArray(existing.off),
      offR: sanitizeStringArray(existing.offR),
    };
  }

  saveUserProgress(userId: string, input: Partial<UserProgress>): UserProgress {
    const current = this.getUserProgress(userId);
    const next: UserProgress = {
      c: input.c !== undefined ? sanitizeCards(input.c) : current.c,
      settings: input.settings !== undefined ? sanitizeSettings(input.settings, current.settings) : current.settings,
      off: input.off !== undefined ? sanitizeStringArray(input.off) : current.off,
      offR: input.offR !== undefined ? sanitizeStringArray(input.offR) : current.offR,
    };
    this.state.progress[userId] = next;
    this.persist();
    return next;
  }

  mergeUserProgress(userId: string, incoming: Partial<UserProgress>): UserProgress {
    const current = this.getUserProgress(userId);
    const incomingCards = sanitizeCards(incoming.c);
    const mergedCards: Record<string, StoredCard> = { ...current.c };
    for (const [k, card] of Object.entries(incomingCards)) {
      const existing = mergedCards[k];
      if (!existing || (card.reps > existing.reps) || (card.last_review ?? 0) > (existing.last_review ?? 0)) {
        mergedCards[k] = card;
      }
    }
    const next: UserProgress = {
      c: mergedCards,
      settings: incoming.settings !== undefined ? sanitizeSettings(incoming.settings, current.settings) : current.settings,
      off: sanitizeStringArray([...current.off, ...sanitizeStringArray(incoming.off)]),
      offR: sanitizeStringArray([...current.offR, ...sanitizeStringArray(incoming.offR)]),
    };
    this.state.progress[userId] = next;
    this.persist();
    return next;
  }

  listUsers(): UserProfile[] {
    return this.state.users.map(toPublicUser);
  }

  setUserRole(userId: string, role: UserRole): { ok: true; user: UserProfile } | { ok: false; error: string } {
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) return { ok: false, error: 'User not found.' };
    if (user.role === 'admin' && role !== 'admin') {
      const adminCount = this.state.users.filter((u) => u.role === 'admin').length;
      if (adminCount <= 1) {
        return { ok: false, error: 'Cannot remove the last admin account.' };
      }
    }
    user.role = role;
    this.persist();
    return { ok: true, user: toPublicUser(user) };
  }

  deleteUser(userId: string, actorId: string): { ok: true } | { ok: false; error: string } {
    if (userId === actorId) {
      return { ok: false, error: 'You cannot delete the account you are signed in with.' };
    }
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) return { ok: false, error: 'User not found.' };
    if (user.role === 'admin') {
      const adminCount = this.state.users.filter((u) => u.role === 'admin').length;
      if (adminCount <= 1) {
        return { ok: false, error: 'Cannot delete the last admin account.' };
      }
    }
    this.state.users = this.state.users.filter((u) => u.id !== userId);
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== userId);
    delete this.state.progress[userId];
    this.persist();
    return { ok: true };
  }
}
