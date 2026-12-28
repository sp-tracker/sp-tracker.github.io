import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 4173);
const HOST = '127.0.0.1';
const SESSION_DAYS = 30;

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'tracker.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_by_username TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT,
    updated_by_username TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_books_updated ON books(updated_at);
`);

const nowIso = () => new Date().toISOString();
const newId = (prefix, bytes = 5) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

// Cloud mode (?cloud=1) talks to Supabase from the browser, so connect-src allows
// Supabase over HTTPS. Local mode still only calls 'self'.
const EXTRA_CONNECT_SRC = process.env.SPT_EXTRA_CONNECT_SRC ? ` ${process.env.SPT_EXTRA_CONNECT_SRC.trim()}` : '';
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https://*.supabase.co${EXTRA_CONNECT_SRC}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendEmpty(res, status, extraHeaders = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store', ...extraHeaders });
  res.end();
}

function readJsonBody(req, limit = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return reject(new HttpError(413, 'Payload is too large.'));
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'Expected a JSON object.'));
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Invalid JSON body.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'Request could not be read.')));
  });
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    token,
    userId,
    Date.now() + maxAge * 1000,
    nowIso()
  );
  return `spt_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function getAuth(req) {
  const token = parseCookies(req).spt_session;
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.token, s.expires_at, u.id, u.username
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return { id: row.id, username: row.username, token: row.token };
}

/* ------------------------------------------------------------------ */
/* Defaults                                                            */
/* ------------------------------------------------------------------ */

function makeDefaultState(userId, username) {
  const t = nowIso();
  const columnDefs = [
    ['TASK 1', '#4C9A6B'],
    ['TASK 2', '#C25A3C'],
    ['TASK 3', '#4D7FBF'],
  ];
  const columns = columnDefs.map(([name, color]) => ({
    id: newId('c'),
    name,
    color,
    width: 200,
    createdAt: t,
    createdBy: userId,
    createdByUsername: username,
    updatedAt: t,
    updatedBy: userId,
    updatedByUsername: username,
  }));
  const rows = Array.from({ length: 6 }, () => ({
    id: newId('r'),
    date: '',
    cells: {},
    createdAt: t,
    createdBy: userId,
    createdByUsername: username,
    updatedAt: t,
    updatedBy: userId,
    updatedByUsername: username,
  }));
  const project = {
    id: newId('p'),
    name: 'Project 1',
    color: '#CE962F',
    dateWidth: 124,
    endsWidth: 88,
    createdAt: t,
    createdBy: userId,
    createdByUsername: username,
    updatedAt: t,
    updatedBy: userId,
    updatedByUsername: username,
    columns,
    rows,
  };
  return { version: 1, projects: [project], removalLog: [] };
}

function parseBookState(row) {
  try {
    const parsed = JSON.parse(row.data);
    if (parsed && typeof parsed === 'object') {
      return {
        version: 1,
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        removalLog: Array.isArray(parsed.removalLog) ? parsed.removalLog : [],
      };
    }
  } catch {
    /* fall through */
  }
  return { version: 1, projects: [], removalLog: [] };
}

function summarizeBook(row) {
  const state = parseBookState(row);
  let workCount = 0;
  let rowCount = 0;
  const colors = [];
  for (const p of state.projects) {
    if (!p || typeof p !== 'object') continue;
    if (typeof p.color === 'string' && !colors.includes(p.color) && colors.length < 6) {
      colors.push(p.color);
    }
    const rows = Array.isArray(p.rows) ? p.rows : [];
    rowCount += rows.length;
    for (const r of rows) {
      const cells = r && r.cells && typeof r.cells === 'object' ? r.cells : {};
      for (const c of Object.values(cells)) {
        if (c && typeof c.value === 'string' && c.value.trim()) workCount += 1;
      }
    }
  }
  return {
    id: row.id,
    name: row.name,
    projectCount: state.projects.length,
    rowCount,
    workCount,
    colors,
    createdAt: row.created_at,
    createdBy: row.created_by,
    createdByUsername: row.created_by_username,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    updatedByUsername: row.updated_by_username,
  };
}

function cleanBookName(input, fallback = null) {
  const name = typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : '';
  if (!name) {
    if (fallback !== null) return fallback;
    throw new HttpError(400, 'Book name is required.');
  }
  if (name.length > 60) throw new HttpError(400, 'Book name must be 60 characters or fewer.');
  return name;
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'simultaneous-project-tracker' });
  }

  if (method === 'POST' && pathname === '/api/register') {
    const body = await readJsonBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[A-Za-z0-9_.-]{3,24}$/.test(username)) {
      throw new HttpError(400, 'Username must be 3–24 characters: letters, numbers, dot, dash or underscore.');
    }
    if (password.length < 4 || password.length > 200) {
      throw new HttpError(400, 'Password must be between 4 and 200 characters.');
    }
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) throw new HttpError(409, 'That username is already taken.');
    let userId = '';
    do {
      userId = `U-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    } while (db.prepare('SELECT 1 AS x FROM users WHERE id = ?').get(userId));
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(password, salt);
    db.prepare(
      'INSERT INTO users (id, username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, username, hash, salt, nowIso());
    const cookie = createSession(userId);
    return sendJson(res, 201, { user: { id: userId, username } }, { 'Set-Cookie': cookie });
  }

  if (method === 'POST' && pathname === '/api/login') {
    const body = await readJsonBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) throw new HttpError(400, 'Enter your username and password.');
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    let ok = false;
    if (row) {
      ok = safeEqualHex(row.password_hash, hashPassword(password, row.password_salt));
    } else {
      // Keep timing roughly comparable for unknown usernames.
      hashPassword(password, '00000000000000000000000000000000');
    }
    if (!ok) throw new HttpError(401, 'Invalid username or password.');
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    const cookie = createSession(row.id);
    return sendJson(res, 200, { user: { id: row.id, username: row.username } }, { 'Set-Cookie': cookie });
  }

  if (method === 'POST' && pathname === '/api/logout') {
    const token = parseCookies(req).spt_session;
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': 'spt_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' }
    );
  }

  // Everything below requires a signed-in account, except the session probe.
  const user = getAuth(req);
  if (method === 'GET' && pathname === '/api/me') {
    return sendJson(res, 200, { user: user ? { id: user.id, username: user.username } : null });
  }
  if (!user) return sendJson(res, 401, { error: 'Sign in to continue.' });

  if (pathname === '/api/books') {
    if (method === 'GET') {
      const rows = db.prepare('SELECT * FROM books ORDER BY updated_at DESC, created_at DESC').all();
      return sendJson(res, 200, { books: rows.map(summarizeBook) });
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const name = cleanBookName(body.name, 'Untitled Book');
      const t = nowIso();
      const id = newId('bk', 6);
      const state = makeDefaultState(user.id, user.username);
      db.prepare(
        `INSERT INTO books (id, name, data, created_at, created_by, created_by_username, updated_at, updated_by, updated_by_username)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, name, JSON.stringify(state), t, user.id, user.username, t, user.id, user.username);
      const row = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
      return sendJson(res, 201, { book: summarizeBook(row), state });
    }
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const bookMatch = pathname.match(/^\/api\/books\/([A-Za-z0-9_-]+)$/);
  if (bookMatch) {
    const id = bookMatch[1];
    const row = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!row) return sendJson(res, 404, { error: 'Book not found.' });

    if (method === 'GET') {
      return sendJson(res, 200, {
        id: row.id,
        name: row.name,
        state: parseBookState(row),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        createdBy: row.created_by,
        createdByUsername: row.created_by_username,
        updatedBy: row.updated_by,
        updatedByUsername: row.updated_by_username,
      });
    }

    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
      const hasState = Object.prototype.hasOwnProperty.call(body, 'state');
      if (!hasName && !hasState) throw new HttpError(400, 'Nothing to update.');
      const t = nowIso();
      if (hasName) {
        const name = cleanBookName(body.name);
        db.prepare('UPDATE books SET name = ?, updated_at = ?, updated_by = ?, updated_by_username = ? WHERE id = ?').run(
          name,
          t,
          user.id,
          user.username,
          id
        );
      }
      if (hasState) {
        const incoming = body.state;
        if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.projects)) {
          throw new HttpError(400, 'Book state must include a projects array.');
        }
        if (incoming.projects.length > 200) throw new HttpError(400, 'Too many projects in one book.');
        const state = {
          version: 1,
          projects: incoming.projects,
          removalLog: Array.isArray(incoming.removalLog) ? incoming.removalLog.slice(0, 1000) : [],
        };
        const serialized = JSON.stringify(state);
        if (serialized.length > 5 * 1024 * 1024) throw new HttpError(413, 'Book is too large to save.');
        db.prepare(
          'UPDATE books SET data = ?, updated_at = ?, updated_by = ?, updated_by_username = ? WHERE id = ?'
        ).run(serialized, t, user.id, user.username, id);
      }
      const updated = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
      if (!updated) throw new HttpError(404, 'Book not found.');
      return sendJson(res, 200, {
        ok: true,
        id,
        name: updated.name,
        updatedAt: updated.updated_at,
        updatedBy: updated.updated_by,
        updatedByUsername: updated.updated_by_username,
      });
    }

    if (method === 'DELETE') {
      db.prepare('DELETE FROM books WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  return sendJson(res, 404, { error: 'API route not found.' });
}

/* ------------------------------------------------------------------ */
/* Static files                                                        */
/* ------------------------------------------------------------------ */

function serveStatic(req, res, url) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    return sendJson(res, 400, { error: 'Bad path.' });
  }
  if (rel === '/') rel = '/index.html';
  if (rel === '/favicon.ico') rel = '/favicon.svg';

  const filePath = path.resolve(PUBLIC_DIR, `.${rel}`);
  const publicPrefix = PUBLIC_DIR.endsWith(path.sep) ? PUBLIC_DIR : PUBLIC_DIR + path.sep;
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(publicPrefix)) {
    return sendJson(res, 403, { error: 'Forbidden.' });
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR') {
        res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Server error');
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    };
    res.writeHead(200, headers);
    if (method === 'HEAD') return res.end();
    res.end(data);
  });
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    return sendJson(res, 400, { error: 'Bad request.' });
  }

  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error('[SPT] request failed:', err);
    if (!res.headersSent) {
      sendJson(res, status, { error: status >= 500 ? 'Server error.' : err.message });
    } else {
      res.end();
    }
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n[SPT] Port ${PORT} is already in use. The tracker may already be running at http://localhost:${PORT}\n`);
  } else {
    console.error('[SPT] Server error:', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[SPT] Simultaneous Project Tracker running at http://localhost:${PORT}`);
  console.log(`[SPT] Data file: ${path.join(DATA_DIR, 'tracker.db')}`);
  console.log('[SPT] Press Ctrl+C to stop.');
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
