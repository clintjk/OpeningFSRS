import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { UserProfile, UserRole } from '../types';

interface AccountPanelProps {
  serverAvailable: boolean;
  setupRequired: boolean;
  allowSignup: boolean;
  token: string | null;
  user: UserProfile | null;
  guestCardCount: number;
  onAuthSuccess: (token: string, user: UserProfile, progress: { c: Record<string, unknown>; settings: unknown; off: string[]; offR: string[] }) => void;
  onLogout: () => void;
  onImportGuestProgress: () => Promise<void>;
  onUsersChanged?: () => void;
}

export function AccountPanel({
  serverAvailable,
  setupRequired,
  allowSignup,
  token,
  user,
  guestCardCount,
  onAuthSuccess,
  onLogout,
  onImportGuestProgress,
  onUsersChanged,
}: AccountPanelProps) {
  const [authTab, setAuthTab] = useState<'login' | 'register'>(setupRequired ? 'register' : 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);

  // Admin user list state
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [armedUserId, setArmedUserId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    if (!token || user?.role !== 'admin') return;
    setLoadingUsers(true);
    try {
      const res = await api.listUsers(token);
      setUsers(res.users);
    } catch (err) {
      setNote({
        text: err instanceof Error ? err.message : 'Could not load accounts.',
        tone: 'bad',
      });
    } finally {
      setLoadingUsers(false);
    }
  }, [token, user?.role]);

  useEffect(() => {
    if (token && user?.role === 'admin') {
      void loadUsers();
    } else {
      setUsers([]);
    }
  }, [token, user?.role, loadUsers]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNote(null);
    setBusy(true);
    try {
      const res = setupRequired
        ? await api.setupAdmin({ name: name.trim(), email: email.trim(), password })
        : authTab === 'register'
          ? await api.register({ name: name.trim(), email: email.trim(), password })
          : await api.login({ email: email.trim(), password });

      setPassword('');
      onAuthSuccess(res.token, res.user, res.progress);
      setNote({
        text: setupRequired
          ? 'Admin account created. You can now edit or delete any opening.'
          : `Signed in as ${res.user.name}.`,
        tone: 'ok',
      });
    } catch (err) {
      setNote({
        text: err instanceof Error ? err.message : 'Authentication failed.',
        tone: 'bad',
      });
    } finally {
      setBusy(false);
    }
  };

  if (!serverAvailable) {
    return (
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-base font-bold">Account</h2>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Server storage is unavailable right now. Changes are saved locally in this browser.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">
            {user ? 'Account' : setupRequired ? 'Create admin account' : 'Sign in'}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            {user
              ? user.role === 'admin'
                ? 'Signed in as admin. You can edit, import, and delete any opening—default or imported.'
                : 'Your progress syncs to your account. Course edits and deletions require an admin.'
              : setupRequired
                ? 'First-time setup: claim the admin account to manage openings and sync progress.'
                : 'Sign in to sync your progress across devices, or keep practising as a guest.'}
          </p>
        </div>

        {!user && !setupRequired && allowSignup && (
          <div
            role="tablist"
            aria-label="Account action"
            className="flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={authTab === 'login'}
              onClick={() => {
                setAuthTab('login');
                setNote(null);
              }}
              className={`min-h-[30px] whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                authTab === 'login'
                  ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authTab === 'register'}
              onClick={() => {
                setAuthTab('register');
                setNote(null);
              }}
              className={`min-h-[30px] whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                authTab === 'register'
                  ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
              }`}
            >
              Create account
            </button>
          </div>
        )}
      </div>

      {user ? (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--bg)] px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[var(--ink)]">
                {user.name}{' '}
                <span className="ml-1 text-xs font-semibold text-[var(--accent)]">
                  {user.role === 'admin' ? '(Admin)' : '(Member)'}
                </span>
              </p>
              <p className="truncate text-xs text-[var(--ink-muted)]">{user.email}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {guestCardCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setNote(null);
                    try {
                      await onImportGuestProgress();
                      setNote({ text: 'Imported browser progress into your account.', tone: 'ok' });
                    } catch (err) {
                      setNote({
                        text: err instanceof Error ? err.message : 'Could not import progress.',
                        tone: 'bad',
                      });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="min-h-[36px] whitespace-nowrap rounded-lg border border-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)] disabled:opacity-45"
                >
                  Import browser progress ({guestCardCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setNote(null);
                  onLogout();
                }}
                className="min-h-[36px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold transition-colors hover:bg-[var(--surface-muted)]"
              >
                Sign out
              </button>
            </div>
          </div>

          {user.role === 'admin' && (
            <div className="border-t border-[var(--border)] pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold">Accounts</h3>
                {loadingUsers && (
                  <span className="text-xs text-[var(--ink-muted)]">Loading…</span>
                )}
              </div>
              <div className="mt-2 divide-y divide-[var(--border)]">
                {users.map((u) => {
                  const isSelf = u.id === user.id;
                  const nextRole: UserRole = u.role === 'admin' ? 'user' : 'admin';
                  return (
                    <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">
                          {u.name}
                          {isSelf && (
                            <span className="ml-1.5 text-xs font-normal text-[var(--ink-muted)]">
                              (you)
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-[var(--ink-muted)]">
                          {u.email} · {u.role === 'admin' ? 'Admin' : 'Member'}
                        </p>
                      </div>
                      {!isSelf && token && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              setNote(null);
                              try {
                                await api.setUserRole(token, u.id, nextRole);
                                await loadUsers();
                                onUsersChanged?.();
                                setNote({
                                  text: `${u.name} is now ${nextRole === 'admin' ? 'an Admin' : 'a Member'}.`,
                                  tone: 'ok',
                                });
                              } catch (err) {
                                setNote({
                                  text: err instanceof Error ? err.message : 'Could not update role.',
                                  tone: 'bad',
                                });
                              }
                            }}
                            className="min-h-[32px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold hover:bg-[var(--surface-muted)]"
                          >
                            {u.role === 'admin' ? 'Make member' : 'Make admin'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (armedUserId !== u.id) {
                                setArmedUserId(u.id);
                                return;
                              }
                              setArmedUserId(null);
                              setNote(null);
                              try {
                                await api.deleteUser(token, u.id);
                                await loadUsers();
                                setNote({ text: `Removed ${u.name}.`, tone: 'ok' });
                              } catch (err) {
                                setNote({
                                  text: err instanceof Error ? err.message : 'Could not remove account.',
                                  tone: 'bad',
                                });
                              }
                            }}
                            className="min-h-[32px] whitespace-nowrap rounded-lg border border-[var(--bad)] px-2.5 text-xs font-semibold text-[var(--bad)] hover:bg-[var(--bad-soft)]"
                          >
                            {armedUserId === u.id ? 'Confirm remove' : 'Remove'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 flex flex-col gap-3">
          {(setupRequired || authTab === 'register') && (
            <input
              type="text"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Display name"
              aria-label="Display name"
              className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            />
          )}
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            aria-label="Email address"
            className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
          />
          <input
            type="password"
            required
            minLength={setupRequired || authTab === 'register' ? 8 : 1}
            autoComplete={setupRequired || authTab === 'register' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={
              setupRequired || authTab === 'register'
                ? 'Password (at least 8 characters)'
                : 'Password'
            }
            aria-label="Password"
            className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-[40px] self-start whitespace-nowrap rounded-lg bg-[var(--ok)] px-5 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-45"
          >
            {busy
              ? 'Please wait…'
              : setupRequired
                ? 'Create admin account'
                : authTab === 'register'
                  ? 'Create account'
                  : 'Sign in'}
          </button>
        </form>
      )}

      {note && (
        <p
          aria-live="polite"
          className={`mt-3 rounded-lg px-3 py-2 text-sm font-medium ${
            note.tone === 'ok'
              ? 'bg-[var(--ok-soft)] text-[var(--ok)]'
              : 'bg-[var(--bad-soft)] text-[var(--bad)]'
          }`}
        >
          {note.text}
        </p>
      )}
    </section>
  );
}
