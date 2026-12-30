import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { AppStore, sanitizeLineDef } from './server/store.ts';
import type { OpeningLineDef, Side, UserProfile, UserRole } from './src/types.ts';

interface AuthRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const store = new AppStore();
const app = express();
app.set('trust proxy', 1);

// Basic response hardening headers (safe inside iframe previews)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '5mb' }));

// Handle malformed JSON request bodies cleanly
app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
  if (err && err.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  if (err && err.status === 413) {
    res.status(413).json({ error: 'Request payload is too large.' });
    return;
  }
  next(err);
});

// Simple per-IP sliding-window limiter for auth endpoints
const authAttempts = new Map<string, number[]>();
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 25;

function checkAuthRateLimit(req: Request, res: Response, next: NextFunction): void {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const recent = (authAttempts.get(key) ?? []).filter((t) => now - t < AUTH_WINDOW_MS);
  if (recent.length >= AUTH_MAX_ATTEMPTS) {
    res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
    return;
  }
  recent.push(now);
  authAttempts.set(key, recent);
  next();
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length >= 20 && token.length <= 200 ? token : null;
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const user = store.getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}

function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    next();
  });
}

// Public catalog bootstrap (never leaks users, hashes, or private progress)
app.get('/api/bootstrap', (_req, res) => {
  res.json({
    setupRequired: store.isSetupRequired(),
    allowSignup: store.isSignupAllowed(),
    openings: store.listOpenings(),
  });
});

// One-time admin claim route (locked permanently once any account exists or ADMIN_PASSWORD env is set)
app.post('/api/auth/setup', checkAuthRateLimit, (req, res) => {
  if (!store.isSetupRequired()) {
    res.status(403).json({ error: 'Admin account is already configured.' });
    return;
  }
  const { name, email, password } = req.body ?? {};
  if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Name, email, and password are required.' });
    return;
  }
  const created = store.createUser({ name, email, password, role: 'admin' });
  if (!created.ok) {
    res.status(400).json({ error: created.error });
    return;
  }
  const token = store.createSession(created.user.id);
  res.status(201).json({
    token,
    user: created.user,
    progress: store.getUserProgress(created.user.id),
  });
});

app.post('/api/auth/register', checkAuthRateLimit, (req, res) => {
  if (store.isSetupRequired()) {
    res.status(409).json({ error: 'Create the admin account first.' });
    return;
  }
  if (!store.isSignupAllowed()) {
    res.status(403).json({ error: 'New account registration is disabled on this server.' });
    return;
  }
  const { name, email, password } = req.body ?? {};
  if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Name, email, and password are required.' });
    return;
  }
  const created = store.createUser({ name, email, password, role: 'user' });
  if (!created.ok) {
    res.status(400).json({ error: created.error });
    return;
  }
  const token = store.createSession(created.user.id);
  res.status(201).json({
    token,
    user: created.user,
    progress: store.getUserProgress(created.user.id),
  });
});

app.post('/api/auth/login', checkAuthRateLimit, (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const user = store.authenticateUser(email, password);
  if (!user) {
    res.status(401).json({ error: 'Incorrect email or password.' });
    return;
  }
  const token = store.createSession(user.id);
  res.json({
    token,
    user,
    progress: store.getUserProgress(user.id),
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.bearerToken) store.revokeToken(req.bearerToken);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({
    user: req.user,
    progress: store.getUserProgress(req.user!.id),
  });
});

// Per-user progress & preferences (strictly scoped to req.user.id)
app.put('/api/me/progress', requireAuth, (req: AuthRequest, res) => {
  const body = req.body ?? {};
  const saved = store.saveUserProgress(req.user!.id, {
    c: body.c,
    settings: body.settings,
    off: body.off,
    offR: body.offR,
  });
  res.json({ progress: saved });
});

app.post('/api/me/progress/import', requireAuth, (req: AuthRequest, res) => {
  const body = req.body ?? {};
  const merged = store.mergeUserProgress(req.user!.id, {
    c: body.c,
    settings: body.settings,
    off: body.off,
    offR: body.offR,
  });
  res.json({ progress: merged });
});

// Admin-only unified course catalog management (starter + imported courses behave identically)
app.post('/api/openings', requireAdmin, (req, res) => {
  const body = req.body ?? {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const side: Side = body.side === 'b' ? 'b' : 'w';
  if (!name) {
    res.status(400).json({ error: 'Opening name is required.' });
    return;
  }
  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    res.status(400).json({ error: 'At least one line is required.' });
    return;
  }
  const lines: OpeningLineDef[] = [];
  for (const rawLine of body.lines.slice(0, 250)) {
    const clean = sanitizeLineDef(rawLine);
    if (clean) lines.push(clean);
  }
  if (!lines.length) {
    res.status(400).json({ error: 'No valid lines provided.' });
    return;
  }
  const created = store.createOpening({
    name,
    side,
    lines,
    posNotes: body.posNotes,
    source: body.source,
  });
  res.status(201).json({ opening: created });
});

app.post('/api/openings/restore-defaults', requireAdmin, (_req, res) => {
  const result = store.restoreDefaultOpenings();
  res.json(result);
});

app.put('/api/openings/:id', requireAdmin, (req, res) => {
  const id = String(req.params.id || '');
  const existing = store.getOpening(id);
  if (!existing) {
    res.status(404).json({ error: 'Opening not found.' });
    return;
  }
  const body = req.body ?? {};
  const patch: {
    name?: string;
    side?: Side;
    lines?: OpeningLineDef[];
    posNotes?: Record<string, string>;
  } = {};

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ error: 'Opening name cannot be empty.' });
      return;
    }
    patch.name = body.name.trim();
  }
  if (body.side === 'w' || body.side === 'b') {
    patch.side = body.side;
  }
  if (body.lines !== undefined) {
    if (!Array.isArray(body.lines)) {
      res.status(400).json({ error: 'Lines must be an array.' });
      return;
    }
    const cleanLines: OpeningLineDef[] = [];
    for (const rawLine of body.lines.slice(0, 250)) {
      const clean = sanitizeLineDef(rawLine);
      if (clean) cleanLines.push(clean);
    }
    patch.lines = cleanLines;
  }
  if (body.posNotes !== undefined) {
    patch.posNotes = body.posNotes;
  }

  const updated = store.updateOpening(id, patch);
  res.json({ opening: updated });
});

app.delete('/api/openings/:id', requireAdmin, (req, res) => {
  const id = String(req.params.id || '');
  if (!store.deleteOpening(id)) {
    res.status(404).json({ error: 'Opening not found.' });
    return;
  }
  res.json({ ok: true });
});

// Admin-only user management
app.get('/api/admin/users', requireAdmin, (_req, res) => {
  res.json({ users: store.listUsers() });
});

app.patch('/api/admin/users/:id/role', requireAdmin, (req, res) => {
  const id = String(req.params.id || '');
  const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'user';
  if (req.body?.role !== 'admin' && req.body?.role !== 'user') {
    res.status(400).json({ error: 'Invalid role.' });
    return;
  }
  const result = store.setUserRole(id, role);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ user: result.user });
});

app.delete('/api/admin/users/:id', requireAdmin, (req: AuthRequest, res) => {
  const id = String(req.params.id || '');
  const result = store.deleteUser(id, req.user!.id);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ ok: true });
});

// Never fall through to SPA HTML for unknown API routes
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function start() {
  if (!IS_PROD) {
    // Vite 8 middlewareMode with hmr/ws disabled still injects /@vite/client pointing
    // at port 24678, which logs "WebSocket closed without opened." in proxied previews.
    // Serve a minimal compatible shim that keeps CSS injection working without a socket.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`
const sheets = new Map();
export function updateStyle(id, content) {
  let el = sheets.get(id);
  if (!el) {
    el = document.createElement('style');
    el.setAttribute('type', 'text/css');
    el.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(el);
    sheets.set(id, el);
  }
  el.textContent = content;
}
export function removeStyle(id) {
  const el = sheets.get(id);
  if (el) {
    el.remove();
    sheets.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');

    // Explicit MIME type for Stockfish WASM so browsers stream-compile it reliably
    app.get(/^\/stockfish-.*\.wasm$/, (req, res) => {
      const safeName = path.basename(req.path);
      const target = path.resolve(distDir, safeName);
      if (!target.startsWith(distDir + path.sep) || !fs.existsSync(target)) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', 'application/wasm');
      res.setHeader('Cache-Control', 'public, max-age=2592000');
      res.sendFile(target);
    });

    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      }),
    );

    app.use(express.static(distDir, { index: false }));

    app.get('*', (req, res) => {
      // Never serve index.html for missing static assets
      if (/\.(?:js|mjs|css|wasm|png|jpg|jpeg|svg|ico|map|json)$/i.test(req.path)) {
        res.status(404).end();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexFile)) {
        res.status(503).send('Application build not found.');
        return;
      }
      res.sendFile(indexFile);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OpeningFSRS server listening on http://0.0.0.0:${PORT}`);
  });
}

void start();
