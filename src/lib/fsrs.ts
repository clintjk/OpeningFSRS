import { createEmptyCard, fsrs, Rating, State, type Card, type FSRS } from 'ts-fsrs';
import type { StoredCard } from '../types';

export function createScheduler(retention: number): FSRS {
  const safeRetention = [0.85, 0.9, 0.95].includes(retention) ? retention : 0.9;
  return fsrs({ request_retention: safeRetention, enable_fuzz: true });
}

export function createNewCard(now = Date.now()): StoredCard {
  const empty = createEmptyCard(new Date(now));
  return {
    due: now,
    stability: empty.stability,
    difficulty: empty.difficulty,
    scheduled_days: empty.scheduled_days,
    learning_steps: empty.learning_steps,
    reps: empty.reps,
    lapses: empty.lapses,
    state: empty.state,
    ok: false,
  };
}

export function migrateLegacyCards(cards: Record<string, unknown>): Record<string, StoredCard> {
  const next: Record<string, StoredCard> = {};
  for (const [rawKey, value] of Object.entries(cards)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const raw = value as Record<string, unknown>;
    const key = rawKey.includes('|')
      ? rawKey
      : `${rawKey.includes(' b ') ? 'caro|' : 'london|'}${rawKey}`;

    if (typeof raw.state === 'number' && typeof raw.due === 'number') {
      const base = createNewCard(raw.due);
      next[key] = {
        ...base,
        due: raw.due,
        stability: typeof raw.stability === 'number' ? raw.stability : base.stability,
        difficulty: typeof raw.difficulty === 'number' ? raw.difficulty : base.difficulty,
        scheduled_days: typeof raw.scheduled_days === 'number' ? raw.scheduled_days : 0,
        learning_steps: typeof raw.learning_steps === 'number' ? raw.learning_steps : 0,
        reps: typeof raw.reps === 'number' ? raw.reps : 0,
        lapses: typeof raw.lapses === 'number' ? raw.lapses : 0,
        state: raw.state,
        last_review: typeof raw.last_review === 'number' ? raw.last_review : undefined,
        ok: Boolean(raw.ok),
      };
    } else if (typeof raw.due === 'number') {
      const n = typeof raw.n === 'number' ? raw.n : 0;
      const days = [0, 1, 3, 7, 16, 35][Math.min(Math.max(0, n), 5)];
      const base = createNewCard(raw.due);
      next[key] = n > 0
        ? {
            ...base,
            state: 2,
            reps: n,
            stability: days,
            difficulty: 5,
            scheduled_days: days,
            due: raw.due,
            last_review: raw.due - days * 86_400_000,
            ok: true,
          }
        : base;
    }
  }
  return next;
}

export function rateCard(
  scheduler: FSRS,
  existing: StoredCard | undefined,
  recalled: boolean,
  now = Date.now(),
): StoredCard {
  const source = existing ?? createNewCard(now);
  const safeState = (source.state >= 0 && source.state <= 3 ? source.state : State.New) as State;
  const inputCard: Card = {
    due: new Date(source.due),
    stability: source.stability,
    difficulty: source.difficulty,
    scheduled_days: source.scheduled_days,
    learning_steps: source.learning_steps,
    reps: source.reps,
    lapses: source.lapses,
    state: safeState,
    last_review: source.last_review ? new Date(source.last_review) : undefined,
  };
  const grade = recalled ? Rating.Good : Rating.Again;
  const result = scheduler.next(inputCard, new Date(now), grade).card;
  return {
    due: result.due.getTime(),
    stability: result.stability,
    difficulty: result.difficulty,
    scheduled_days: result.scheduled_days,
    learning_steps: result.learning_steps,
    reps: result.reps,
    lapses: result.lapses,
    state: result.state,
    last_review: result.last_review ? result.last_review.getTime() : undefined,
    ok: recalled,
  };
}

export function isDue(card: StoredCard | undefined, now = Date.now()): boolean {
  return !card || card.due <= now;
}
