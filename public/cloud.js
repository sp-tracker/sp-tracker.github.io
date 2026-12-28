/*
 * Simultaneous Project Tracker — minimal Supabase client (cloud mode).
 *
 * Talks directly to Supabase Auth (GoTrue) and PostgREST with fetch(), so the app
 * stays dependency-free and works under the strict CSP (script-src 'self').
 * Requires window.SPT_CONFIG from config.js.
 */
(() => {
  'use strict';

  const CFG = window.SPT_CONFIG || {};
  const SESSION_KEY = 'spt.supabase.session';
  const PKCE_KEY = 'spt.supabase.pkce';
  const DEFAULT_ID_DOMAIN = 'users.spt.local';

  const BOOK_SELECT = [
    'id',
    'name',
    'state',
    'version',
    'owner_id',
    'created_at',
    'created_by',
    'created_by_username',
    'updated_at',
    'updated_by',
    'updated_by_username',
    'is_public',
    'owner:profiles!books_owner_id_fkey(username,display_name,email)',
    'book_members(user_id,role)',
  ].join(',');

  class CloudError extends Error {
    constructor(message, status = 0, code = '') {
      super(message);
      this.name = 'CloudError';
      this.status = status;
      this.code = code;
    }
  }

  let refreshPromise = null;
  let settingsPromise = null;
  let settingsCache = null;

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  const base = () => String(CFG.supabaseUrl || '').trim().replace(/\/+$/, '');
  const anonKey = () => String(CFG.supabaseAnonKey || '').trim();

  function configured() {
    const url = base();
    const key = anonKey();
    return !!url && !!key && /^https?:\/\//i.test(url) && !url.includes('<') && !key.includes('<');
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function randomHex(bytes) {
    const arr = crypto.getRandomValues(new Uint8Array(bytes));
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function b64url(bytes) {
    let str = '';
    for (const b of bytes) str += String.fromCharCode(b);
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function readBody(res) {
    return res.text().then((text) => {
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Session storage + refresh                                           */
  /* ------------------------------------------------------------------ */

  function readSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      return s && s.access_token ? s : null;
    } catch {
      return null;
    }
  }

  function writeSession(session) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      /* storage may be unavailable (private mode); session stays in memory only via return value */
    }
  }

  function clearSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
  }

  function normalizeSession(data) {
    const expiresIn = Number(data.expires_in) || 3600;
    const expiresAt = Number(data.expires_at) || Math.floor(Date.now() / 1000) + expiresIn;
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || '',
      expires_at: expiresAt,
      user: data.user || null,
    };
  }

  async function forceRefresh() {
    const stored = readSession();
    if (!stored || !stored.refresh_token) return null;
    if (!refreshPromise) {
      refreshPromise = (async () => {
        let res;
        try {
          res = await fetch(`${base()}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST',
            headers: { apikey: anonKey(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: stored.refresh_token }),
          });
        } catch {
          throw new CloudError('Cannot reach the cloud service. Check your connection.', 0);
        }
        if (!res.ok) {
          clearSession();
          return null;
        }
        const data = await readBody(res);
        if (!data || !data.access_token) {
          clearSession();
          return null;
        }
        const next = normalizeSession(data);
        if (!next.user && stored.user) next.user = stored.user;
        writeSession(next);
        return next;
      })().finally(() => {
        refreshPromise = null;
      });
    }
    return refreshPromise;
  }

  async function ensureSession() {
    const session = readSession();
    if (!session) return null;
    const now = Math.floor(Date.now() / 1000);
    if (!session.expires_at || session.expires_at > now + 60) return session;
    return forceRefresh();
  }

  /* ------------------------------------------------------------------ */
  /* Auth                                                                */
  /* ------------------------------------------------------------------ */

  function mapAuthError(data, status) {
    const code = String((data && (data.error_code || data.code)) || '');
    const msg = String((data && (data.msg || data.error_description || data.message || data.error)) || '');
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'Invalid ID or password.';
    if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) return 'This account is not confirmed yet. Ask the workspace admin.';
    if (code === 'email_domain_not_allowed' || /database error/i.test(msg)) {
      return 'This account is not allowed to sign in. Use your institution Google account or an ID issued by the workspace owner.';
    }
    if (status === 429 || /rate limit/i.test(msg)) return 'Too many attempts. Wait a minute and try again.';
    return msg || `Sign-in failed (${status || 'network'}).`;
  }

  async function consumeCallback() {
    const url = new URL(location.href);
    const query = url.searchParams;
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    const errorDesc = query.get('error_description') || hash.get('error_description') || '';
    const errorCode = query.get('error_code') || hash.get('error_code') || query.get('error') || hash.get('error') || '';
    const code = query.get('code') || '';
    if (!code && !errorDesc && !errorCode) return;

    // Clean the URL first so a reload never replays a one-time code.
    for (const key of ['code', 'error', 'error_code', 'error_description']) query.delete(key);
    const hashHasTokens = /(?:^#|&)(?:error|error_description|error_code|access_token|refresh_token|token_type|expires_in|provider_token|provider_refresh_token)=/.test(url.hash);
    history.replaceState(null, '', url.pathname + (query.toString() ? `?${query.toString()}` : '') + (hashHasTokens ? '' : url.hash));

    if (errorDesc || errorCode) {
      try {
        sessionStorage.removeItem(PKCE_KEY);
      } catch {
        /* ignore */
      }
      if (errorCode === 'access_denied') throw new CloudError('Google sign-in was cancelled.', 400);
      throw new CloudError(mapAuthError({ error_code: errorCode, error_description: errorDesc }, 400), 400, errorCode);
    }

    let verifier = '';
    try {
      verifier = sessionStorage.getItem(PKCE_KEY) || '';
      sessionStorage.removeItem(PKCE_KEY);
    } catch {
      verifier = '';
    }
    if (!verifier) throw new CloudError('The sign-in request expired. Press “Continue with Google” again.', 400);

    let res;
    try {
      res = await fetch(`${base()}/auth/v1/token?grant_type=pkce`, {
        method: 'POST',
        headers: { apikey: anonKey(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
      });
    } catch {
      throw new CloudError('Cannot reach the cloud service. Check your connection.', 0);
    }
    const data = await readBody(res);
    if (!res.ok || !data || !data.access_token) {
      throw new CloudError(mapAuthError(data, res.status), res.status || 400, (data && (data.error_code || data.code)) || '');
    }
    writeSession(normalizeSession(data));
  }

  async function getSettings() {
    if (settingsCache) return settingsCache;
    const fallback = () => ({
      id_email_domain: CFG.idEmailDomain || DEFAULT_ID_DOMAIN,
      allowed_email_domains: Array.isArray(CFG.allowedEmailDomains) ? CFG.allowedEmailDomains : [],
    });
    if (!settingsPromise) {
      settingsPromise = (async () => {
        try {
          const res = await fetch(`${base()}/rest/v1/app_settings?id=eq.true&select=id_email_domain,allowed_email_domains`, {
            headers: { apikey: anonKey(), Accept: 'application/json' },
          });
          if (res.ok) {
            const rows = await res.json();
            if (Array.isArray(rows) && rows[0] && rows[0].id_email_domain) {
              settingsCache = rows[0];
              return rows[0];
            }
          }
        } catch {
          /* fall through to defaults */
        }
        return fallback();
      })().finally(() => {
        settingsPromise = null;
      });
    }
    return settingsPromise;
  }

  async function fetchProfile(session, { retries = 4 } = {}) {
    const userId = session && session.user && session.user.id;
    if (!userId) throw new CloudError('Sign in to continue.', 401);
    for (let attempt = 0; attempt < retries; attempt += 1) {
      const rows = await rest(`profiles?id=eq.${encodeURIComponent(userId)}&select=id,username,display_name,email,role`);
      if (Array.isArray(rows) && rows[0]) {
        const p = rows[0];
        return {
          id: p.id,
          username: p.username,
          displayName: p.display_name || p.username,
          email: p.email || (session.user && session.user.email) || '',
          role: p.role || 'member',
        };
      }
      await sleep(350);
    }
    throw new CloudError('Your profile could not be loaded. Make sure the Supabase setup SQL was run.', 500, 'profile_missing');
  }

  async function init() {
    let callbackError = '';
    try {
      await consumeCallback();
    } catch (err) {
      callbackError = err.message || 'Sign-in failed.';
    }
    let session = null;
    try {
      session = await ensureSession();
    } catch (err) {
      return { user: null, error: err.message || 'Cannot reach the cloud service. Check your connection.' };
    }
    if (!session) return { user: null, error: callbackError };
    try {
      const user = await fetchProfile(session);
      return { user, error: callbackError };
    } catch (err) {
      if (err.status === 401) {
        clearSession();
        return { user: null, error: err.message || 'Your session expired. Sign in again.' };
      }
      return { user: null, error: callbackError || err.message || 'Could not load your profile.' };
    }
  }

  async function signInWithGoogle() {
    if (!configured()) throw new CloudError('Cloud sign-in is not configured.', 400);
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = b64url(new Uint8Array(digest));
    try {
      sessionStorage.setItem(PKCE_KEY, verifier);
    } catch {
      /* ignore */
    }
    const redirectTo = `${location.origin}${location.pathname}`;
    const url = new URL(`${base()}/auth/v1/authorize`);
    url.searchParams.set('provider', 'google');
    url.searchParams.set('redirect_to', redirectTo);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 's256');
    location.assign(url.toString());
  }

  async function signInWithPassword(username, password) {
    const settings = await getSettings();
    const domain = String(settings.id_email_domain || CFG.idEmailDomain || DEFAULT_ID_DOMAIN)
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    const email = `${String(username || '').trim().toLowerCase()}@${domain}`;
    let res;
    try {
      res = await fetch(`${base()}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: anonKey(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      throw new CloudError('Cannot reach the cloud service. Check your connection.', 0);
    }
    const data = await readBody(res);
    if (!res.ok || !data || !data.access_token) {
      throw new CloudError(mapAuthError(data, res.status), res.status || 400, (data && (data.error_code || data.code)) || '');
    }
    const session = normalizeSession(data);
    writeSession(session);
    try {
      return await fetchProfile(session, { retries: 3 });
    } catch (err) {
      clearSession();
      throw err;
    }
  }

  async function signOut() {
    const session = readSession();
    if (session && session.access_token) {
      try {
        await fetch(`${base()}/auth/v1/logout`, {
          method: 'POST',
          headers: { apikey: anonKey(), Authorization: `Bearer ${session.access_token}` },
        });
      } catch {
        /* local sign-out below still applies */
      }
    }
    clearSession();
    try {
      sessionStorage.removeItem(PKCE_KEY);
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* PostgREST                                                           */
  /* ------------------------------------------------------------------ */

  const RPC_ERRORS = {
    not_authenticated: ['Sign in to continue.', 401],
    not_allowed: ["You don't have permission to do that.", 403],
    version_conflict: ['This book was changed by someone else. Reopen it to load the latest version.', 409],
    invalid_state: ['The book data was not valid.', 400],
    too_many_projects: ['Too many projects in one book.', 400],
    book_too_large: ['This book is too large to save.', 413],
    user_not_found: ['No account was found with that ID or email.', 404],
    cannot_share_with_owner: ['You already own this book.', 400],
    invalid_role: ['Pick a valid role.', 400],
    invalid_name: ['Book name must be 1–60 characters.', 400],
  };

  async function restJson(res) {
    const data = await readBody(res);
    if (res.ok) return data;
    const d = data && typeof data === 'object' ? data : {};
    const raw = String(d.message || d.error_description || d.msg || d.error || `Request failed (${res.status}).`);
    const code = String(d.error_code || d.code || '');
    if (code === 'P0001' && RPC_ERRORS[raw]) {
      const [message, status] = RPC_ERRORS[raw];
      throw new CloudError(message, status, raw);
    }
    if (res.status === 401) throw new CloudError('Your session expired. Sign in again.', 401, code);
    throw new CloudError(raw, res.status, code);
  }

  async function rest(path, { method = 'GET', body, prefer, keepalive = false, retry = true } = {}) {
    const session = await ensureSession();
    if (!session) throw new CloudError('Sign in to continue.', 401);
    const headers = {
      apikey: anonKey(),
      Authorization: `Bearer ${session.access_token}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    let res;
    try {
      res = await fetch(`${base()}/rest/v1/${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        keepalive,
      });
    } catch {
      throw new CloudError('Cannot reach the cloud service. Check your connection.', 0);
    }
    if (res.status === 401 && retry) {
      const next = await forceRefresh();
      if (next) return rest(path, { method, body, prefer, keepalive, retry: false });
    }
    return restJson(res);
  }

  /* ------------------------------------------------------------------ */
  /* State helpers (mirror of the Node server's book logic)              */
  /* ------------------------------------------------------------------ */

  function normalizeState(raw) {
    let parsed = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
    }
    if (parsed && typeof parsed === 'object') {
      return {
        version: 1,
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        removalLog: Array.isArray(parsed.removalLog) ? parsed.removalLog : [],
      };
    }
    return { version: 1, projects: [], removalLog: [] };
  }

  function summarizeState(state) {
    let workCount = 0;
    let rowCount = 0;
    const colors = [];
    for (const p of state.projects || []) {
      if (!p || typeof p !== 'object') continue;
      if (typeof p.color === 'string' && !colors.includes(p.color) && colors.length < 6) colors.push(p.color);
      const rows = Array.isArray(p.rows) ? p.rows : [];
      rowCount += rows.length;
      for (const r of rows) {
        const cells = r && r.cells && typeof r.cells === 'object' ? r.cells : {};
        for (const c of Object.values(cells)) {
          if (c && typeof c.value === 'string' && c.value.trim()) workCount += 1;
        }
      }
    }
    return { projectCount: (state.projects || []).length, rowCount, workCount, colors };
  }

  function defaultState(user) {
    const t = new Date().toISOString();
    const uid = user.id;
    const username = user.username;
    const audit = () => ({
      createdAt: t,
      createdBy: uid,
      createdByUsername: username,
      updatedAt: t,
      updatedBy: uid,
      updatedByUsername: username,
    });
    const colors = ['#4C9A6B', '#C25A3C', '#4D7FBF'];
    const columns = colors.map((color, i) => ({
      id: `c_${randomHex(5)}`,
      name: `TASK ${i + 1}`,
      color,
      width: 200,
      ...audit(),
    }));
    const rows = Array.from({ length: 6 }, () => ({
      id: `r_${randomHex(5)}`,
      date: '',
      cells: {},
      ...audit(),
    }));
    const project = {
      id: `p_${randomHex(5)}`,
      name: 'Project 1',
      color: '#CE962F',
      dateWidth: 124,
      endsWidth: 88,
      ...audit(),
      columns,
      rows,
    };
    return { version: 1, projects: [project], removalLog: [] };
  }

  function mapBookRow(row, user, { includeState = false } = {}) {
    const state = normalizeState(row.state);
    const summary = summarizeState(state);
    const owner = row.owner || null;
    const members = Array.isArray(row.book_members) ? row.book_members : [];
    const mine = members.find((m) => m.user_id === user.id);
    const role = row.owner_id === user.id ? 'owner' : mine && (mine.role === 'editor' || mine.role === 'viewer') ? mine.role : 'viewer';
    const mapped = {
      id: row.id,
      name: row.name,
      ...summary,
      role,
      isPublic: row.is_public === true,
      ownerId: row.owner_id,
      ownerUsername: owner ? owner.username : '',
      ownerDisplayName: owner ? owner.display_name : '',
      ownerEmail: owner ? owner.email : '',
      memberCount: members.length,
      version: Number(row.version) || 1,
      createdAt: row.created_at,
      createdBy: row.created_by,
      createdByUsername: row.created_by_username || '',
      updatedAt: row.updated_at,
      updatedBy: row.updated_by || '',
      updatedByUsername: row.updated_by_username || '',
    };
    if (includeState) mapped.state = state;
    return mapped;
  }

  /* ------------------------------------------------------------------ */
  /* Books                                                               */
  /* ------------------------------------------------------------------ */

  async function listBooks(user) {
    const rows = await rest(`books?select=${encodeURIComponent(BOOK_SELECT)}&order=${encodeURIComponent('updated_at.desc,created_at.desc')}`);
    return (Array.isArray(rows) ? rows : []).map((row) => mapBookRow(row, user));
  }

  async function getBook(id, user) {
    const rows = await rest(`books?id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(BOOK_SELECT)}`);
    if (!Array.isArray(rows) || !rows.length) {
      throw new CloudError('Book not found, or you no longer have access to it.', 404, 'not_found');
    }
    return mapBookRow(rows[0], user, { includeState: true });
  }

  // Anonymous read-only lookup of the public demo book (no session required).
  async function getPublicDemo() {
    let res;
    try {
      res = await fetch(`${base()}/rest/v1/rpc/get_public_demo`, {
        method: 'POST',
        headers: { apikey: anonKey(), 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}',
      });
    } catch {
      throw new CloudError('Cannot reach the cloud service. Check your connection.', 0);
    }
    const data = await readBody(res);
    if (!res.ok) {
      const msg = data && typeof data === 'object' ? data.message || data.error || '' : '';
      throw new CloudError(msg || `Could not load the public demo (${res.status}).`, res.status);
    }
    return data || null;
  }

  async function createBook(name, user) {
    const state = defaultState(user);
    const body = {
      id: crypto.randomUUID(),
      name,
      state,
      owner_id: user.id,
      created_by: user.id,
      created_by_username: user.username,
      updated_by: user.id,
      updated_by_username: user.username,
    };
    const rows = await rest(`books?select=${encodeURIComponent(BOOK_SELECT)}`, {
      method: 'POST',
      body,
      prefer: 'return=representation',
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new CloudError('Could not create the book.', 500);
    return { book: mapBookRow(row, user), state };
  }

  async function saveBook(id, state, baseVersion, { keepalive = false } = {}) {
    const rows = await rest('rpc/save_book_state', {
      method: 'POST',
      body: { p_book_id: id, p_base_version: baseVersion, p_state: state },
      keepalive,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new CloudError('Save failed.', 500);
    return { version: Number(row.version) || baseVersion + 1, updatedAt: row.updated_at };
  }

  async function deleteBook(id) {
    const rows = await rest(`books?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      prefer: 'return=representation',
    });
    if (!Array.isArray(rows) || !rows.length) {
      throw new CloudError('Only the book owner can delete this book.', 403, 'not_allowed');
    }
    return { ok: true };
  }

  async function renameBook(id, name) {
    const data = await rest('rpc/rename_book', {
      method: 'POST',
      body: { p_book_id: id, p_name: name },
    });
    const d = data && typeof data === 'object' ? data : {};
    return {
      version: Number(d.version) || 0,
      updatedAt: d.updated_at || '',
      updatedBy: d.updated_by || '',
      updatedByUsername: d.updated_by_username || '',
    };
  }

  async function bookVersion(id) {
    const rows = await rest(`books?id=eq.${encodeURIComponent(id)}&select=version,updated_at,updated_by_username`);
    if (!Array.isArray(rows) || !rows.length) return null;
    return {
      version: Number(rows[0].version) || 1,
      updatedAt: rows[0].updated_at,
      updatedByUsername: rows[0].updated_by_username || '',
    };
  }

  /* ------------------------------------------------------------------ */
  /* Sharing                                                             */
  /* ------------------------------------------------------------------ */

  async function listMembers(bookId) {
    const id = encodeURIComponent(bookId);
    const [memberRows, inviteRows] = await Promise.all([
      rest(
        `book_members?book_id=eq.${id}&select=${encodeURIComponent(
          'user_id,role,created_at,profile:profiles!book_members_user_id_fkey(username,display_name,email)'
        )}&order=created_at.asc`
      ),
      rest(`book_invites?book_id=eq.${id}&select=email,role,created_at&order=created_at.asc`),
    ]);
    const members = (Array.isArray(memberRows) ? memberRows : []).map((row) => {
      const profile = row.profile || {};
      return {
        userId: row.user_id,
        role: row.role === 'viewer' ? 'viewer' : 'editor',
        username: profile.username || '',
        displayName: profile.display_name || profile.username || '',
        email: profile.email || '',
        pending: false,
        createdAt: row.created_at,
      };
    });
    const invites = (Array.isArray(inviteRows) ? inviteRows : []).map((row) => ({
      userId: '',
      role: row.role === 'viewer' ? 'viewer' : 'editor',
      username: '',
      displayName: '',
      email: row.email || '',
      pending: true,
      createdAt: row.created_at,
    }));
    return members.concat(invites);
  }

  async function shareBook(bookId, identifier, role) {
    const rows = await rest('rpc/share_book', {
      method: 'POST',
      body: { p_book_id: bookId, p_identifier: identifier, p_role: role },
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row
      ? {
          userId: row.user_id || '',
          username: row.username || '',
          displayName: row.display_name || row.username || '',
          email: row.email || '',
          role: row.role,
          pending: !!row.pending,
        }
      : null;
  }

  async function unshareBook(bookId, userId) {
    await rest('rpc/unshare_book', { method: 'POST', body: { p_book_id: bookId, p_user_id: userId } });
    return { ok: true };
  }

  async function unshareInvite(bookId, email) {
    await rest('rpc/unshare_book_invite', { method: 'POST', body: { p_book_id: bookId, p_email: email } });
    return { ok: true };
  }

  /* ------------------------------------------------------------------ */
  /* Admin (Edge Function: admin-users)                                  */
  /* ------------------------------------------------------------------ */

  async function listProfiles() {
    const rows = await rest('profiles?select=id,username,display_name,email,role,created_at&order=created_at.asc');
    return (Array.isArray(rows) ? rows : []).map((p) => ({
      id: p.id,
      username: p.username,
      displayName: p.display_name || p.username,
      email: p.email || '',
      role: p.role || 'member',
      createdAt: p.created_at,
    }));
  }

  async function admin(action, payload = {}, retry = true) {
    const session = await ensureSession();
    if (!session) throw new CloudError('Sign in to continue.', 401);
    let res;
    try {
      res = await fetch(`${base()}/functions/v1/admin-users`, {
        method: 'POST',
        headers: {
          apikey: anonKey(),
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, ...payload }),
      });
    } catch {
      throw new CloudError('Cannot reach the cloud service. Check your connection.', 0);
    }
    if (res.status === 401 && retry) {
      const next = await forceRefresh();
      if (next) return admin(action, payload, false);
      throw new CloudError('Sign in to continue.', 401);
    }
    const data = await readBody(res);
    if (!res.ok) {
      const msg =
        res.status === 401
          ? 'Sign in to continue.'
          : data && typeof data === 'object'
            ? data.error || data.message || data.msg || ''
            : '';
      throw new CloudError(msg || `Request failed (${res.status}).`, res.status, (data && data.error_code) || '');
    }
    return data;
  }

  function forgetSession() {
    clearSession();
    try {
      sessionStorage.removeItem(PKCE_KEY);
    } catch {
      /* ignore */
    }
  }

  window.SPTCloud = {
    configured,
    init,
    signInWithGoogle,
    signInWithPassword,
    signOut,
    forgetSession,
    getSettings,
    listBooks,
    getBook,
    getPublicDemo,
    createBook,
    saveBook,
    renameBook,
    deleteBook,
    bookVersion,
    listMembers,
    shareBook,
    unshareBook,
    unshareInvite,
    listProfiles,
    admin,
    defaultState,
    CloudError,
  };
})();
