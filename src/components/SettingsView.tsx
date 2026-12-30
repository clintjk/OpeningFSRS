import { useEffect, useState, type ChangeEvent } from 'react';
import { BOARD_PALETTES } from '../data/openings';
import { fetchLichessStudy, parseStudyPgn, type ParsedStudy } from '../lib/lichess';
import { cleanMoves } from '../lib/repertoire';
import { parseBackup } from '../lib/storage';
import type {
  BoardPalette,
  CompiledDeck,
  Opening,
  OpeningLineDef,
  PersistedData,
  Settings,
  Side,
  ThemeMode,
  UserProfile,
} from '../types';
import { AccountPanel } from './AccountPanel';

interface ActionResult {
  ok: true;
  message?: string;
  id?: string;
}

interface ActionError {
  ok: false;
  reason: string;
}

type Result = ActionResult | ActionError;

interface SettingsViewProps {
  openings: Opening[];
  data: PersistedData;
  managedOpeningId: string | null;
  onSelectManagedOpening: (id: string) => void;
  managedDeck: CompiledDeck | null;
  onUpdateSettings: (patch: Partial<Settings>) => void;
  // Auth / server state
  serverAvailable: boolean;
  setupRequired: boolean;
  allowSignup: boolean;
  token: string | null;
  user: UserProfile | null;
  guestCardCount: number;
  onAuthSuccess: (
    token: string,
    user: UserProfile,
    progress: { c: Record<string, unknown>; settings: unknown; off: string[]; offR: string[] },
  ) => void;
  onLogout: () => void;
  onImportGuestProgress: () => Promise<void>;
  // Unified catalog management (admin)
  onUpdateOpeningMeta: (openingId: string, name: string, side: Side) => Promise<Result>;
  onAddLine: (openingId: string, name: string, rawMoves: string, note: string) => Promise<Result>;
  onEditLine: (
    openingId: string,
    lineIndex: number,
    next: OpeningLineDef,
  ) => Promise<Result>;
  onDeleteLine: (openingId: string, lineIndex: number) => Promise<Result>;
  onAddOpening: (name: string, side: Side, rawRows: string) => Promise<Result>;
  onImportStudy: (study: ParsedStudy) => Promise<Result>;
  onDeleteOpening: (openingId: string) => Promise<Result>;
  onRestoreDefaults: () => Promise<Result>;
  // Personal progress actions
  onResetOpeningProgress: (openingId: string) => void;
  onImportBackup: (next: PersistedData) => void;
}

function sourceLabel(opening: Opening): string {
  if (opening.source === 'lichess') return 'Lichess study';
  if (opening.source === 'starter') return 'Starter';
  return 'Custom';
}

export function SettingsView({
  openings,
  data,
  managedOpeningId,
  onSelectManagedOpening,
  managedDeck,
  onUpdateSettings,
  serverAvailable,
  setupRequired,
  allowSignup,
  token,
  user,
  guestCardCount,
  onAuthSuccess,
  onLogout,
  onImportGuestProgress,
  onUpdateOpeningMeta,
  onAddLine,
  onEditLine,
  onDeleteLine,
  onAddOpening,
  onImportStudy,
  onDeleteOpening,
  onRestoreDefaults,
  onResetOpeningProgress,
  onImportBackup,
}: SettingsViewProps) {
  const isAdmin = user?.role === 'admin';
  const managedOpening =
    (managedOpeningId ? openings.find((o) => o.id === managedOpeningId) : undefined) ??
    openings[0] ??
    null;

  const [metaName, setMetaName] = useState(managedOpening?.name ?? '');
  const [metaSide, setMetaSide] = useState<Side>(managedOpening?.side ?? 'w');
  useEffect(() => {
    setMetaName(managedOpening?.name ?? '');
    setMetaSide(managedOpening?.side ?? 'w');
  }, [managedOpening?.id, managedOpening?.name, managedOpening?.side]);

  const [newLineName, setNewLineName] = useState('');
  const [newLineText, setNewLineText] = useState('');
  const [newLineNote, setNewLineNote] = useState('');
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingText, setEditingText] = useState('');
  const [editingNote, setEditingNote] = useState('');
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [newOpeningName, setNewOpeningName] = useState('');
  const [newOpeningSide, setNewOpeningSide] = useState<Side>('w');
  const [newOpeningRows, setNewOpeningRows] = useState('');

  const [backupText, setBackupText] = useState('');
  const [backupNote, setBackupNote] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);

  // Lichess / PGN study importer
  const [importTab, setImportTab] = useState<'url' | 'pgn'>('url');
  const [studyUrl, setStudyUrl] = useState('');
  const [studyPgn, setStudyPgn] = useState('');
  const [studyTitle, setStudyTitle] = useState('');
  const [studySide, setStudySide] = useState<'auto' | Side>('auto');
  const [includeVariations, setIncludeVariations] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);

  const confirmTap = (key: string) => {
    if (armedKey === key) {
      setArmedKey(null);
      return true;
    }
    setArmedKey(key);
    return false;
  };

  const handleImportUrl = async () => {
    setImportNote(null);
    setImporting(true);
    try {
      const parsed = await fetchLichessStudy(studyUrl, {
        overrideTitle: studyTitle.trim() || undefined,
        overrideSide: studySide === 'auto' ? undefined : studySide,
        includeVariations,
      });
      const res = await onImportStudy(parsed);
      if (res.ok) {
        setStudyUrl('');
        setStudyTitle('');
        if (res.id) onSelectManagedOpening(res.id);
        setImportNote({ text: res.message || 'Study imported.', tone: 'ok' });
      } else {
        setImportNote({ text: res.reason, tone: 'bad' });
      }
    } catch (err) {
      setImportNote({
        text: err instanceof Error ? err.message : 'Could not import that Lichess study.',
        tone: 'bad',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleImportPgnText = async (rawPgn: string) => {
    setImportNote(null);
    setImporting(true);
    try {
      const parsed = parseStudyPgn(rawPgn, {
        overrideTitle: studyTitle.trim() || undefined,
        overrideSide: studySide === 'auto' ? undefined : studySide,
        includeVariations,
      });
      const res = await onImportStudy(parsed);
      if (res.ok) {
        setStudyPgn('');
        setStudyTitle('');
        if (res.id) onSelectManagedOpening(res.id);
        setImportNote({ text: res.message || 'Study imported.', tone: 'ok' });
      } else {
        setImportNote({ text: res.reason, tone: 'bad' });
      }
    } catch (err) {
      setImportNote({
        text: err instanceof Error ? err.message : 'Could not read that PGN.',
        tone: 'bad',
      });
    } finally {
      setImporting(false);
    }
  };

  const handlePgnFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setStudyPgn(text);
      if (text.trim()) {
        void handleImportPgnText(text);
      }
    };
    reader.onerror = () => {
      setImportNote({ text: 'Could not read the selected file.', tone: 'bad' });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
      {/* Account & Admin Access */}
      <AccountPanel
        serverAvailable={serverAvailable}
        setupRequired={setupRequired}
        allowSignup={allowSignup}
        token={token}
        user={user}
        guestCardCount={guestCardCount}
        onAuthSuccess={onAuthSuccess}
        onLogout={onLogout}
        onImportGuestProgress={onImportGuestProgress}
      />

      {/* Appearance */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-base font-bold">Appearance</h2>
        <div className="mt-3 divide-y divide-[var(--border)]">
          <label className="flex min-h-[48px] items-center justify-between gap-4 py-2 text-sm">
            <span>Theme</span>
            <select
              value={data.settings.theme}
              onChange={(e) => onUpdateSettings({ theme: e.target.value as ThemeMode })}
              className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label className="flex min-h-[48px] items-center justify-between gap-4 py-2 text-sm">
            <span>Board colours</span>
            <select
              value={data.settings.board}
              onChange={(e) => onUpdateSettings({ board: e.target.value as BoardPalette })}
              className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            >
              {Object.entries(BOARD_PALETTES).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-[48px] items-center justify-between gap-4 py-2 text-sm">
            <span>Coordinates</span>
            <input
              type="checkbox"
              checked={data.settings.coords}
              onChange={(e) => onUpdateSettings({ coords: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
          <label className="flex min-h-[48px] items-center justify-between gap-4 py-2 text-sm">
            <span>Sound</span>
            <input
              type="checkbox"
              checked={data.settings.sound}
              onChange={(e) => onUpdateSettings({ sound: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
          <label className="flex min-h-[48px] items-center justify-between gap-4 py-2 text-sm">
            <span>Evaluation bar in Explore</span>
            <input
              type="checkbox"
              checked={data.settings.eval}
              onChange={(e) => onUpdateSettings({ eval: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
          <label className="flex min-h-[48px] items-center justify-between gap-4 py-2 text-sm">
            <span>Review target</span>
            <select
              value={String(data.settings.retention)}
              onChange={(e) => onUpdateSettings({ retention: Number(e.target.value) })}
              className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            >
              <option value="0.85">Fewer reviews (85%)</option>
              <option value="0.9">Balanced (90%)</option>
              <option value="0.95">Remember more (95%)</option>
            </select>
          </label>
        </div>
      </section>

      {/* Import from Lichess study / PGN (Admin only) */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Import from Lichess</h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              {isAdmin
                ? 'Imports chapters, sidelines, and move notes into the shared opening catalog.'
                : 'Sign in as an admin above to import Lichess studies into the shared catalog.'}
            </p>
          </div>
          {isAdmin && (
            <div
              role="tablist"
              aria-label="Import source"
              className="flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={importTab === 'url'}
                onClick={() => {
                  setImportTab('url');
                  setImportNote(null);
                }}
                className={`min-h-[30px] whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                  importTab === 'url'
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                Study link
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={importTab === 'pgn'}
                onClick={() => {
                  setImportTab('pgn');
                  setImportNote(null);
                }}
                className={`min-h-[30px] whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                  importTab === 'pgn'
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                PGN file
              </button>
            </div>
          )}
        </div>

        {isAdmin && (
          <div className="mt-4 flex flex-col gap-3">
            {importTab === 'url' ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={studyUrl}
                  onChange={(e) => setStudyUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && studyUrl.trim() && !importing) {
                      void handleImportUrl();
                    }
                  }}
                  placeholder="https://lichess.org/study/abcdefgh or 8-char ID"
                  aria-label="Lichess study URL or ID"
                  className="min-h-[40px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
                />
                <button
                  type="button"
                  disabled={importing || !studyUrl.trim()}
                  onClick={() => void handleImportUrl()}
                  className="min-h-[40px] shrink-0 whitespace-nowrap rounded-lg bg-[var(--ok)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {importing ? 'Fetching…' : 'Import study'}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <textarea
                  rows={4}
                  value={studyPgn}
                  onChange={(e) => setStudyPgn(e.target.value)}
                  placeholder="Paste a Lichess study PGN (multiple chapters supported, { notes } preserved)"
                  aria-label="Study PGN text"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs font-mono-num"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={importing || !studyPgn.trim()}
                    onClick={() => void handleImportPgnText(studyPgn)}
                    className="min-h-[40px] whitespace-nowrap rounded-lg bg-[var(--ok)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {importing ? 'Importing…' : 'Import PGN'}
                  </button>
                  <label className="inline-flex min-h-[40px] cursor-pointer items-center whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold transition-colors hover:bg-[var(--surface-muted)]">
                    Upload .pgn
                    <input
                      type="file"
                      accept=".pgn,.txt"
                      onChange={handlePgnFile}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={studyTitle}
                onChange={(e) => setStudyTitle(e.target.value)}
                placeholder="Custom name (optional)"
                aria-label="Custom course name"
                className="min-h-[38px] min-w-[160px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
              <select
                value={studySide}
                onChange={(e) => setStudySide(e.target.value as 'auto' | Side)}
                aria-label="Course side"
                className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              >
                <option value="auto">Auto-detect side</option>
                <option value="w">I play White</option>
                <option value="b">I play Black</option>
              </select>
              <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 text-xs text-[var(--ink-muted)]">
                <input
                  type="checkbox"
                  checked={includeVariations}
                  onChange={(e) => setIncludeVariations(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span className="whitespace-nowrap">Include sidelines</span>
              </label>
            </div>

            {importTab === 'url' && (
              <p className="text-xs text-[var(--ink-muted)]">
                Private studies cannot be fetched directly — export them from Lichess as PGN and use the PGN file tab.
              </p>
            )}

            {importNote && (
              <p
                aria-live="polite"
                className={`rounded-lg px-3 py-2 text-sm font-medium ${
                  importNote.tone === 'ok'
                    ? 'bg-[var(--ok-soft)] text-[var(--ok)]'
                    : 'bg-[var(--bad-soft)] text-[var(--bad)]'
                }`}
              >
                {importNote.text}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Unified Openings Catalog Manager */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Openings</h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              {isAdmin
                ? 'Starter and imported openings are managed the same way—edit, rename, or delete any of them.'
                : 'Reset your progress on any opening below. Only admins can modify or delete shared openings.'}
            </p>
          </div>
          {openings.length > 0 && managedOpening && (
            <select
              aria-label="Opening to manage"
              value={managedOpening.id}
              onChange={(e) => {
                onSelectManagedOpening(e.target.value);
                setEditingIndex(null);
                setArmedKey(null);
                setNote(null);
              }}
              className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold"
            >
              {openings.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.side === 'w' ? 'White' : 'Black'})
                </option>
              ))}
            </select>
          )}
        </div>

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

        {!managedOpening ? (
          <div className="mt-4 rounded-lg bg-[var(--bg)] p-4 text-sm text-[var(--ink-muted)]">
            <p>No openings are currently in the catalog.</p>
            {isAdmin && (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  const res = await onRestoreDefaults();
                  setSaving(false);
                  setNote(
                    res.ok
                      ? { text: res.message || 'Restored starter openings.', tone: 'ok' }
                      : { text: res.reason, tone: 'bad' },
                  );
                }}
                className="mt-3 min-h-[38px] rounded-lg bg-[var(--ok)] px-4 py-1.5 text-sm font-semibold text-white"
              >
                Restore starter openings
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Admin metadata editor (works identically for starter & imported courses) */}
            {isAdmin && (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--bg)] p-3">
                <input
                  type="text"
                  value={metaName}
                  onChange={(e) => setMetaName(e.target.value)}
                  aria-label="Opening name"
                  className="min-h-[38px] min-w-[160px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold"
                />
                <select
                  value={metaSide}
                  onChange={(e) => setMetaSide(e.target.value as Side)}
                  aria-label="Opening side"
                  className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
                >
                  <option value="w">White</option>
                  <option value="b">Black</option>
                </select>
                <span className="text-xs text-[var(--ink-muted)] whitespace-nowrap px-1">
                  {sourceLabel(managedOpening)}
                </span>
                <button
                  type="button"
                  disabled={
                    saving ||
                    !metaName.trim() ||
                    (metaName.trim() === managedOpening.name && metaSide === managedOpening.side)
                  }
                  onClick={async () => {
                    setSaving(true);
                    const res = await onUpdateOpeningMeta(managedOpening.id, metaName.trim(), metaSide);
                    setSaving(false);
                    setNote(
                      res.ok
                        ? { text: res.message || 'Opening updated.', tone: 'ok' }
                        : { text: res.reason, tone: 'bad' },
                    );
                  }}
                  className="min-h-[38px] whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-white disabled:opacity-45"
                >
                  Save
                </button>
              </div>
            )}

            {managedDeck && managedDeck.rejected.length > 0 && (
              <div className="mt-3 rounded-lg border border-[var(--bad)]/40 bg-[var(--bad-soft)] p-3 text-sm">
                <p className="font-semibold text-[var(--bad)]">Skipped lines</p>
                <ul className="mt-1 space-y-1 text-xs text-[var(--ink)]">
                  {managedDeck.rejected.map((r, idx) => (
                    <li key={idx}>
                      <span className="font-semibold">{r.name}:</span> {r.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Unified line list */}
            <div className="mt-4 divide-y divide-[var(--border)]">
              {managedOpening.lines.length === 0 ? (
                <p className="py-3 text-sm text-[var(--ink-muted)]">No lines in this opening yet.</p>
              ) : (
                managedOpening.lines.map((line, idx) => {
                  const isEditing = editingIndex === idx;
                  const key = `l:${managedOpening.id}:${idx}`;
                  return (
                    <div key={key} className="py-3 first:pt-0 last:pb-0">
                      {isEditing && isAdmin ? (
                        <div className="flex flex-col gap-2">
                          <input
                            type="text"
                            aria-label="Line name"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold"
                          />
                          <textarea
                            rows={2}
                            aria-label="Edit line moves"
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-sm font-mono-num"
                          />
                          <input
                            type="text"
                            aria-label="Line note (optional)"
                            value={editingNote}
                            onChange={(e) => setEditingNote(e.target.value)}
                            placeholder="Optional coaching note"
                            className="min-h-[36px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={async () => {
                                setSaving(true);
                                const res = await onEditLine(managedOpening.id, idx, {
                                  name: editingName.trim() || line.name,
                                  weight: line.weight,
                                  moves: cleanMoves(editingText),
                                  ...(editingNote.trim() ? { note: editingNote.trim() } : {}),
                                });
                                setSaving(false);
                                if (res.ok) {
                                  setEditingIndex(null);
                                  setNote({ text: res.message || 'Line saved.', tone: 'ok' });
                                } else {
                                  setNote({ text: res.reason, tone: 'bad' });
                                }
                              }}
                              className="min-h-[38px] rounded-lg bg-[var(--ok)] px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-45"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingIndex(null)}
                              className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-sm font-semibold">{line.name}</span>
                          </div>
                          <p className="mt-1 break-words text-xs text-[var(--ink-muted)] font-mono-num">
                            {line.moves}
                          </p>
                          {line.note && (
                            <p className="mt-1 text-xs text-[var(--accent)]">{line.note}</p>
                          )}
                          {isAdmin && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingIndex(idx);
                                  setEditingName(line.name);
                                  setEditingText(line.moves);
                                  setEditingNote(line.note ?? '');
                                  setNote(null);
                                }}
                                className="min-h-[34px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold hover:bg-[var(--surface-muted)]"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={async () => {
                                  if (!confirmTap(key)) return;
                                  setSaving(true);
                                  const res = await onDeleteLine(managedOpening.id, idx);
                                  setSaving(false);
                                  setNote(
                                    res.ok
                                      ? { text: res.message || 'Line deleted.', tone: 'ok' }
                                      : { text: res.reason, tone: 'bad' },
                                  );
                                }}
                                className="min-h-[34px] rounded-lg border border-[var(--bad)] px-3 py-1 text-xs font-semibold text-[var(--bad)] hover:bg-[var(--bad-soft)] disabled:opacity-45"
                              >
                                {armedKey === key ? 'Press again to delete' : 'Delete'}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Admin: Add a line */}
            {isAdmin && (
              <div className="mt-5 border-t border-[var(--border)] pt-4">
                <h3 className="text-sm font-bold">Add a line</h3>
                <div className="mt-2 flex flex-col gap-2">
                  <input
                    type="text"
                    value={newLineName}
                    onChange={(e) => setNewLineName(e.target.value)}
                    placeholder="Line name (optional)"
                    aria-label="New line name"
                    className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
                  />
                  <textarea
                    rows={2}
                    value={newLineText}
                    onChange={(e) => setNewLineText(e.target.value)}
                    placeholder="e4 c6 d4 d5 (PGN comments and move numbers are stripped automatically)"
                    aria-label="New line"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-sm font-mono-num"
                  />
                  <input
                    type="text"
                    value={newLineNote}
                    onChange={(e) => setNewLineNote(e.target.value)}
                    placeholder="Coaching note (optional)"
                    aria-label="New line note"
                    className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                  />
                  <button
                    type="button"
                    disabled={saving || !newLineText.trim()}
                    onClick={async () => {
                      setSaving(true);
                      const res = await onAddLine(
                        managedOpening.id,
                        newLineName,
                        newLineText,
                        newLineNote,
                      );
                      setSaving(false);
                      if (res.ok) {
                        setNewLineName('');
                        setNewLineText('');
                        setNewLineNote('');
                        setNote({ text: res.message || 'Line added.', tone: 'ok' });
                      } else {
                        setNote({ text: res.reason, tone: 'bad' });
                      }
                    }}
                    className="min-h-[40px] self-start rounded-lg bg-[var(--ok)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-45"
                  >
                    Add line
                  </button>
                </div>
              </div>
            )}

            {/* Danger & reset actions */}
            <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={() => {
                  if (confirmTap(`reset:${managedOpening.id}`)) {
                    onResetOpeningProgress(managedOpening.id);
                    setNote({ text: `Your progress cleared for ${managedOpening.name}.`, tone: 'ok' });
                  }
                }}
                className="min-h-[40px] rounded-lg border border-[var(--bad)] px-4 py-2 text-sm font-semibold text-[var(--bad)] hover:bg-[var(--bad-soft)]"
              >
                {armedKey === `reset:${managedOpening.id}` ? 'Press again to erase' : 'Reset my progress'}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (!confirmTap(`del:${managedOpening.id}`)) return;
                    setSaving(true);
                    const res = await onDeleteOpening(managedOpening.id);
                    setSaving(false);
                    setNote(
                      res.ok
                        ? { text: res.message || `Deleted ${managedOpening.name}.`, tone: 'ok' }
                        : { text: res.reason, tone: 'bad' },
                    );
                  }}
                  className="min-h-[40px] rounded-lg border border-[var(--bad)] px-4 py-2 text-sm font-semibold text-[var(--bad)] hover:bg-[var(--bad-soft)] disabled:opacity-45"
                >
                  {armedKey === `del:${managedOpening.id}` ? 'Press again to delete' : 'Delete opening'}
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    const res = await onRestoreDefaults();
                    setSaving(false);
                    setNote(
                      res.ok
                        ? { text: res.message || 'Checked starter openings.', tone: 'ok' }
                        : { text: res.reason, tone: 'bad' },
                    );
                  }}
                  className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)] disabled:opacity-45"
                >
                  Restore missing starters
                </button>
              )}
            </div>
          </>
        )}

        {/* Admin: Create a new opening */}
        {isAdmin && (
          <details className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4">
            <summary className="cursor-pointer text-sm font-semibold">Add a new opening</summary>
            <div className="mt-3 flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newOpeningName}
                  onChange={(e) => setNewOpeningName(e.target.value)}
                  placeholder="Opening name"
                  aria-label="Opening name"
                  className="min-h-[40px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
                />
                <select
                  value={newOpeningSide}
                  onChange={(e) => setNewOpeningSide(e.target.value as Side)}
                  aria-label="Your side"
                  className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
                >
                  <option value="w">I play White</option>
                  <option value="b">I play Black</option>
                </select>
              </div>
              <textarea
                rows={4}
                value={newOpeningRows}
                onChange={(e) => setNewOpeningRows(e.target.value)}
                placeholder="One line per row"
                aria-label="Opening lines"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-sm font-mono-num"
              />
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  const res = await onAddOpening(newOpeningName, newOpeningSide, newOpeningRows);
                  setSaving(false);
                  if (res.ok) {
                    setNewOpeningName('');
                    setNewOpeningRows('');
                    if (res.id) onSelectManagedOpening(res.id);
                    setNote({ text: res.message || 'Opening added.', tone: 'ok' });
                  } else {
                    setNote({ text: res.reason, tone: 'bad' });
                  }
                }}
                className="min-h-[40px] self-start rounded-lg bg-[var(--ok)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-45"
              >
                Add opening
              </button>
            </div>
          </details>
        )}
      </section>

      {/* Personal progress backup */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-base font-bold">Progress backup</h2>
        <textarea
          rows={3}
          value={backupText}
          onChange={(e) => setBackupText(e.target.value)}
          aria-label="Backup text"
          placeholder="Export to copy your progress, or paste a backup here"
          className="mt-3 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs font-mono-num"
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              const json = JSON.stringify(data);
              setBackupText(json);
              if (navigator.clipboard?.writeText) {
                navigator.clipboard.writeText(json).then(
                  () => setBackupNote({ text: 'Copied backup to clipboard.', tone: 'ok' }),
                  () => setBackupNote({ text: 'Backup ready above — select and copy it.', tone: 'ok' }),
                );
              } else {
                setBackupNote({ text: 'Backup ready above — select and copy it.', tone: 'ok' });
              }
            }}
            className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)]"
          >
            Export
          </button>
          <button
            type="button"
            onClick={() => {
              const res = parseBackup(backupText);
              if (!res.ok) {
                setBackupNote({ text: res.error, tone: 'bad' });
                return;
              }
              onImportBackup(res.data);
              setBackupNote({ text: 'Progress backup imported.', tone: 'ok' });
            }}
            className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)]"
          >
            Import
          </button>
        </div>
        {backupNote && (
          <p
            aria-live="polite"
            className={`mt-2 text-sm font-medium ${
              backupNote.tone === 'ok' ? 'text-[var(--ok)]' : 'text-[var(--bad)]'
            }`}
          >
            {backupNote.text}
          </p>
        )}
      </section>

      {/* About */}
      <details className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <summary className="cursor-pointer text-sm font-semibold">About</summary>
        <p className="mt-2 text-sm text-[var(--ink-muted)]">
          Starter and imported openings are stored together on the server inside your self-hosted data volume.
          Each account keeps its own FSRS progress. Engine: Stockfish 19 (GPL-3.0). Chess pieces by Colin M.L. Burnett (CC BY-SA 3.0).
        </p>
      </details>
    </div>
  );
}
