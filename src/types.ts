export type Side = 'w' | 'b';
export type ThemeMode = 'system' | 'light' | 'dark';
export type BoardPalette = 'blue' | 'green' | 'brown';
export type AppMode = 'learn' | 'mix' | 'review' | 'settings';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export type OpeningSource = 'starter' | 'custom' | 'lichess';
export type UserRole = 'admin' | 'user';

export interface OpeningLineDef {
  name: string;
  weight: number;
  moves: string;
  note?: string;
}

export interface Opening {
  id: string;
  name: string;
  side: Side;
  lines: OpeningLineDef[];
  custom?: boolean;
  source?: OpeningSource;
  posNotes?: Record<string, string>;
  updatedAt?: number;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: number;
}

export interface UserProgress {
  c: Record<string, StoredCard>;
  settings: Settings;
  off: string[];
  offR: string[];
}

export interface BootstrapResponse {
  setupRequired: boolean;
  allowSignup: boolean;
  openings: Opening[];
}

export interface StoredCard {
  due: number;
  stability: number;
  difficulty: number;
  elapsed_days?: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review?: number;
  ok: boolean;
}

export interface Settings {
  theme: ThemeMode;
  board: BoardPalette;
  coords: boolean;
  eval: boolean;
  retention: number;
  sound: boolean;
}

export interface PersistedData {
  c: Record<string, StoredCard>;
  settings: Settings;
  lines: Record<string, string[]>;
  custom: Array<{ id: string; name: string; side: Side }>;
  off: string[];
  offR: string[];
  hidden: Record<string, string[]>;
  names: Record<string, string>;
  /** Optional chapter/line intro notes keyed by normalized move string */
  lineNotes?: Record<string, string>;
  /** Optional per-position coaching notes keyed by openingId|fen4 */
  posNotes?: Record<string, string>;
}

export interface CompiledCardRef {
  key: string;
  ply: number;
}

export interface CompiledLine {
  opening: Opening;
  name: string;
  weight: number;
  moves: string[];
  cards: CompiledCardRef[];
  note?: string;
}

export interface CompiledDeck {
  opening: Opening;
  lines: CompiledLine[];
  answers: Record<string, string>;
  rejected: Array<{ name: string; moves: string; reason: string }>;
}

export interface DueItem {
  line: CompiledLine;
  ply: number;
  key: string;
}

export interface MoveArrow {
  from: string;
  to: string;
}

export interface EngineEval {
  cp: number;
  mate: number | null;
  best?: string;
}

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'missing-wasm' | 'error';

export interface ExploreMatch {
  opening: Opening;
  names: string[];
  nextMoves: string[];
  isCurrent: boolean;
  isYourTurn: boolean;
  lastMatchedMoves: string[];
  isEndOfLine: boolean;
}
