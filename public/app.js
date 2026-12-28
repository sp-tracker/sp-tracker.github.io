(() => {
  'use strict';

  /* ======================================================================
     CONSTANTS
     ====================================================================== */

  const DAY_MS = 86400000;
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const WEEKDAYS_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const WEEKDAYS_ONE = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  const PALETTE = [
    { key: 'clay', name: 'Clay', hex: '#C25A3C' },
    { key: 'ochre', name: 'Ochre', hex: '#CE962F' },
    { key: 'olive', name: 'Olive', hex: '#8FA33F' },
    { key: 'sage', name: 'Sage', hex: '#4C9A6B' },
    { key: 'teal', name: 'Teal', hex: '#2F9C99' },
    { key: 'slate', name: 'Slate', hex: '#4D7FBF' },
    { key: 'violet', name: 'Violet', hex: '#8059B3' },
    { key: 'rose', name: 'Rose', hex: '#C2547A' },
    { key: 'taupe', name: 'Taupe', hex: '#A58363' },
    { key: 'graphite', name: 'Graphite', hex: '#737A86' },
  ];
  const PALETTE_BY_KEY = new Map(PALETTE.map((c) => [c.key, c]));
  const COLUMN_ORDER = ['sage', 'clay', 'slate', 'ochre', 'olive', 'teal', 'violet', 'rose', 'taupe', 'graphite'].map((k) => PALETTE_BY_KEY.get(k).hex);
  const TAB_ORDER = ['ochre', 'teal', 'rose', 'violet', 'olive', 'slate', 'clay', 'sage', 'taupe', 'graphite'].map((k) => PALETTE_BY_KEY.get(k).hex);

  const GANTT_AXIS_W = 240;
  const GANTT_AXIS_W_MOBILE = 150;
  const GANTT_HEAD_H = 40;
  const GANTT_BASE_DAY_W = 48;
  const GANTT_BASE_ROW_H = 30;
  const GANTT_ROW_MIN_H = 20;
  const GANTT_ROW_MAX_H = 80;
  const GANTT_ZOOM_MIN = 0.01;
  const GANTT_ZOOM_MAX = 3;
  const EDITOR_ZOOM_MIN = 0.1;
  const EDITOR_ZOOM_MAX = 2.5;
  const TAB_MIN_W = 96;
  const TAB_MAX_W = 480;
  const MAX_EVENT_DAYS = 3660;
  const DARK_BASE = '#0b0c0f';
  const DARK_SURFACE = '#111316';
  const DARK_ROW = '#0c0d10';

  const SAVE_LABELS = {
    saved: 'SAVED',
    dirty: 'UNSAVED',
    saving: 'SAVING…',
    error: 'SAVE FAILED · RETRY',
    readonly: 'VIEW ONLY',
    local: 'SAVED LOCALLY',
  };

  const SAVE_TITLES = {
    saved: 'All changes are saved to this book.',
    dirty: 'Changes are waiting to be saved.',
    saving: 'Saving changes to the book.',
    error: 'Save failed. Click to retry.',
    readonly: 'You have view-only access to this book. Ask the owner for edit access.',
    local: 'Demo changes are stored in this browser only — the public demo is unchanged for everyone else.',
  };

  // 'local' = Node server + SQLite on this machine. 'supabase' = static GitHub Pages
  // build using Supabase Auth + Postgres (see cloud.js).
  let BACKEND = 'local';
  const isCloud = () => BACKEND === 'supabase';
  const cloud = () => window.SPTCloud || null;
  const bookRole = () => (isCloud() ? state.activeBook?.role || 'viewer' : 'owner');
  const isLocalDemo = () => isCloud() && !!state.activeBook && state.activeBook.localDemo === true;
  const isReadOnly = () => isCloud() && !!state.activeBook && bookRole() === 'viewer' && !state.activeBook.localDemo;
  const isBookOwner = () => !isCloud() || bookRole() === 'owner';

  // Public demo edits live in this browser only (never sent to the server).
  const demoDraftKey = (bookId) => `spt.demoDraft.${bookId}`;
  function readDemoDraft(bookId) {
    try {
      const raw = localStorage.getItem(demoDraftKey(bookId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.state && Array.isArray(parsed.state.projects)) return parsed;
    } catch {
      /* ignore unreadable drafts */
    }
    return null;
  }
  function writeDemoDraft(bookId, state, name = '') {
    try {
      localStorage.setItem(demoDraftKey(bookId), JSON.stringify({ savedAt: nowIso(), name, state }));
      return true;
    } catch {
      return false;
    }
  }

  // Each book has its own shareable URL: ?book=<unique book id> (plus the public demo book).
  // Access is still enforced by the backend/RLS — a link alone never grants access.
  const PENDING_BOOK_KEY = 'spt.pendingBook';
  const BOOK_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

  function requestedBookId() {
    try {
      const raw = new URLSearchParams(location.search).get('book') || '';
      return BOOK_ID_RE.test(raw) ? raw : '';
    } catch {
      return '';
    }
  }

  function readPendingBookId() {
    try {
      const raw = sessionStorage.getItem(PENDING_BOOK_KEY) || '';
      return BOOK_ID_RE.test(raw) ? raw : '';
    } catch {
      return '';
    }
  }

  function setPendingBookId(bookId) {
    try {
      if (bookId && BOOK_ID_RE.test(bookId)) sessionStorage.setItem(PENDING_BOOK_KEY, bookId);
      else sessionStorage.removeItem(PENDING_BOOK_KEY);
    } catch {
      /* sessionStorage may be unavailable; the URL still carries the id when present */
    }
  }

  function canonicalBookUrl(bookId) {
    const url = new URL(location.href);
    url.search = `?book=${encodeURIComponent(bookId)}`;
    url.hash = '';
    return url.toString();
  }

  function syncLocationForBook(bookId) {
    try {
      const url = new URL(location.href);
      const current = new URLSearchParams(location.search);
      const params = new URLSearchParams();
      // Keep local development switches (?cloud=1 / ?local=1) while navigating inside the app.
      for (const key of ['cloud', 'local']) {
        if (current.has(key)) params.set(key, current.get(key) || '1');
      }
      if (bookId) params.set('book', bookId);
      const qs = params.toString();
      const next = `${url.pathname}${qs ? `?${qs}` : ''}`;
      if (`${location.pathname}${location.search}` !== next) history.replaceState(null, '', next);
    } catch {
      /* history is unavailable in some embedded/file contexts */
    }
  }

  async function copyBookLink(bookId) {
    const id = String(bookId || state.activeBook?.id || '');
    if (!id) return false;
    const link = canonicalBookUrl(id);
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(link);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = link;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (ok) {
      showToast('Book link copied.');
      return true;
    }
    // Clipboard access can be blocked (older browsers, permissions, embedded views).
    // Fall back to a visible, pre-selected link box so the link can always be copied.
    const visibleInput = [$('#share-link-input'), $('#book-link-modal-input')].find((el) => el && el.value === link);
    if (visibleInput) {
      visibleInput.focus();
      visibleInput.select();
    } else {
      openBookLinkModal(id);
    }
    showToast('Press Ctrl+C to copy the selected link.');
    return false;
  }

  function openBookLinkModal(bookId) {
    const book = state.books.find((b) => b.id === bookId) || (state.activeBook && state.activeBook.id === bookId ? state.activeBook : null);
    const name = book?.name || 'this book';
    const link = canonicalBookUrl(bookId);
    closePopover({ runCancel: false });
    closeTabMenu();
    hideTooltip();
    openModal(`<div class="modal-backdrop" data-backdrop>
      <div class="modal modal-share" role="dialog" aria-modal="true" aria-labelledby="link-title">
        <div class="modal-bar"><span>BOOK LINK</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
        <div class="modal-body">
          <p class="modal-kicker">SHARE LINK</p>
          <h2 id="link-title">Copy the link for “${esc(name)}”.</h2>
          <p class="modal-copy">${isCloud() ? 'Only the owner and the emails given access to this book can open this link. Recipients must sign in with that email.' : 'Anyone signed in to this local app on this machine can open this link.'}</p>
          <div class="share-link-row">
            <input id="book-link-modal-input" type="text" readonly value="${escAttr(link)}" aria-label="Book link" spellcheck="false" data-autofocus>
            <button type="button" class="btn btn-solid share-link-copy" data-action="copy-book-link-modal" data-book-id="${escAttr(bookId)}">COPY LINK</button>
          </div>
        </div>
      </div>
    </div>`, 'link');
    requestAnimationFrame(() => {
      const input = $('#book-link-modal-input');
      if (input) {
        input.focus();
        input.select();
      }
    });
  }

  function openShortcutsModal() {
    closePopover({ runCancel: false });
    closeTabMenu();
    closeMobileSheets();
    hideTooltip();
    const rows = [
      { keys: ['Alt', 'N'], desc: 'Insert a new row below the selected row' },
      { keys: ['Shift', 'C'], desc: 'Add a new task column at the far right' },
      { keys: ['Alt', 'M'], desc: 'Open the selected task cell’s three-dot event menu' },
      { keys: ['Alt', 'A'], desc: 'Open the Ancestor Manager for the selected task cell' },
      { keys: ['Ctrl', 'K'], desc: 'Search books, projects and tasks (⌘K on macOS)' },
      { keys: ['Ctrl', 'C'], desc: 'Copy the dragged cell range (⌘C on macOS)' },
      { keys: ['Ctrl', 'X'], desc: 'Cut the selected cell range (⌘X on macOS)' },
      { keys: ['Ctrl', 'V'], desc: 'Paste copied cells at the selected cell (⌘V on macOS)' },
      { keys: ['Ctrl', 'Z'], desc: 'Undo the last change in this book (⌘Z on macOS)' },
      { keys: ['Delete', 'Backspace'], join: 'space', desc: 'Remove the contents of the selected cell or range' },
      { keys: ['↑', '↓', '←', '→'], join: 'space', desc: 'Move the selected cell' },
      { keys: ['Enter'], desc: 'Edit a task cell, open a date picker, or close the cell menu / ancestor manager' },
      { keys: ['Esc'], desc: 'Close a menu or dialog, or clear the selected cell' },
      { keys: ['A–Z', '0–9'], join: 'space', desc: 'Start typing in the selected task cell' },
    ];
    const rowsHTML = rows
      .map((row) => {
        const sep = row.join === 'space' ? ' ' : '<span class="shortcut-plus" aria-hidden="true">+</span>';
        return `<div class="shortcut-row">
        <span class="shortcut-keys">${row.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(sep)}</span>
        <span class="shortcut-desc">${esc(row.desc)}</span>
      </div>`;
      })
      .join('');
    openModal(`<div class="modal-backdrop" data-backdrop>
      <div class="modal modal-share modal-shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
        <div class="modal-bar"><span>HELP / SHORTCUTS</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
        <div class="modal-body">
          <p class="modal-kicker">KEYBOARD</p>
          <h2 id="shortcuts-title">Keyboard shortcuts.</h2>
          <p class="modal-copy">Editor shortcuts work when a cell is selected and you are not typing in a field.</p>
          <div class="shortcut-list">${rowsHTML}</div>
        </div>
      </div>
    </div>`, 'shortcuts');
  }

  function fmtUserRef(id) {
    const s = String(id || 'unknown');
    return isCloud() && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s.slice(0, 8) : s;
  }

  function ensureCanEdit() {
    if (!isReadOnly()) return true;
    showToast(state.guestDemo ? 'View only — sign in to edit books.' : 'View only — ask the book owner for edit access.');
    return false;
  }

  /* ======================================================================
     STATE
     ====================================================================== */

  const state = {
    screen: 'auth',
    authMode: 'login',
    user: null,
    guestDemo: false,
    books: [],
    activeBook: null,
    deniedBookId: '',
    saveStatus: 'saved',
    ui: createEmptyUi(),
  };

  function createEmptyUi() {
    let frac = 0.5;
    try {
      const stored = Number(localStorage.getItem('spt.splitFrac'));
      if (Number.isFinite(stored) && stored >= 0.15 && stored <= 0.85) frac = stored;
    } catch {
      /* ignore */
    }
    return {
      activeProjectId: null,
      editorZoom: 1,
      ganttScale: 1,
      ganttEffectiveScale: 1,
      ganttMode: 'tab',
      ganttSelected: [],
      mapScale: 1,
      bottomView: 'gantt',
      rangeSelection: null,
      splitFrac: frac,
      splitTop: 0,
      dragging: false,
      openMobileSheet: null,
      renaming: false,
      locatedWork: null,
      ganttAxisW: null,
      ganttAxisWCurrent: 240,
      ganttRowHeights: {},
      selectedCell: null,
    };
  }

  let saveTimer = null;
  let saveInFlight = null;
  let openBookSeq = 0;
  let dataVersion = 0;
  let savedVersion = 0;
  let saveErrorFatal = false;
  let ganttRaf = null;
  let resizeRaf = null;
  let colResizeDrag = null;
  let ganttResizeDrag = null;
  let tabResizeDrag = null;
  let rangeDrag = null;
  let rangeDragSuppressClick = false;
  let rangeDragSuppressTimer = null;
  let cellClipboard = null;
  const undoStacks = new Map();
  const UNDO_LIMIT = 50;
  let activeEditUndo = null;

  let popover = null;
  let popoverDrag = null;
  let modalKind = null;
  let toastTimer = null;
  let searchState = null;
  const tipState = { target: null, pinned: false };

  /* ======================================================================
     DOM SHORTCUTS + BASIC UTILITIES
     ====================================================================== */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function searchIconSvg() {
    return '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.3 10.3 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/></svg>';
  }

  function themeToggleIconsHTML() {
    return `<span class="theme-icon theme-icon-sun" aria-hidden="true"><svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="3.1" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.42 1.42M11.53 11.53l1.42 1.42M12.95 3.05l-1.42 1.42M4.47 11.53l-1.42 1.42" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg></span><span class="theme-icon theme-icon-moon" aria-hidden="true"><svg viewBox="0 0 16 16" width="15" height="15"><path d="M13.4 9.9A5.9 5.9 0 0 1 6.1 2.6 5.9 5.9 0 1 0 13.4 9.9Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="miter"/></svg></span>`;
  }

  function currentTheme() {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function refreshThemeUi() {
    const theme = currentTheme();
    const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    const tip = `THEME\n${theme === 'dark' ? 'Dark theme is active. Click for light.' : 'Light theme is active. Click for dark.'}`;
    $$('[data-action="toggle-theme"]').forEach((btn) => {
      btn.setAttribute('aria-label', label);
      if (btn.dataset.tip !== undefined) btn.dataset.tip = tip;
    });
  }

  function toggleTheme() {
    if (window.SPTTheme && typeof window.SPTTheme.toggle === 'function') {
      window.SPTTheme.toggle();
    } else {
      document.documentElement.setAttribute('data-theme', currentTheme() === 'dark' ? 'light' : 'dark');
    }
    refreshThemeUi();
    if (window.SPTTheme && typeof window.SPTTheme.apply === 'function') window.SPTTheme.apply();
  }

  function isMobileUi() {
    return window.matchMedia('(max-width: 760px)').matches;
  }

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escAttr(value) {
    return esc(value).replace(/\r?\n/g, '&#10;');
  }

  function truncate(value, max = 48) {
    const s = String(value ?? '');
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value));
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function uid(prefix) {
    let random = '';
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      random = window.crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    } else {
      random = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    }
    return `${prefix}_${random}`;
  }

  const nowIso = () => new Date().toISOString();

  function hexToRgb(hex) {
    let h = String(hex || '#666666').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    if (!Number.isFinite(n)) return { r: 102, g: 102, b: 102 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function mixColor(hex, alpha, base = DARK_SURFACE) {
    const a = hexToRgb(hex);
    const b = hexToRgb(base);
    const mix = (x, y) => Math.round(x * alpha + y * (1 - alpha));
    return `rgb(${mix(a.r, b.r)}, ${mix(a.g, b.g)}, ${mix(a.b, b.b)})`;
  }

  function colorName(hex) {
    const found = PALETTE.find((c) => c.hex.toLowerCase() === String(hex || '').toLowerCase());
    return found ? found.name : 'Custom';
  }

  function normalizeHex(hex) {
    return String(hex || '').toUpperCase();
  }

  // Earlier muted palettes are upgraded to the current richer colors on load.
  const LEGACY_COLORS = {
    '#A35D48': '#C25A3C',
    '#B26A52': '#C25A3C',
    '#AD8642': '#CE962F',
    '#B8944A': '#CE962F',
    '#7A8350': '#8FA33F',
    '#8C965B': '#8FA33F',
    '#5D8065': '#4C9A6B',
    '#6A9273': '#4C9A6B',
    '#4B7B7A': '#2F9C99',
    '#57918F': '#2F9C99',
    '#5A6E8F': '#4D7FBF',
    '#6680A3': '#4D7FBF',
    '#75618A': '#8059B3',
    '#86719D': '#8059B3',
    '#965A6B': '#C2547A',
    '#A96A7D': '#C2547A',
    '#847567': '#A58363',
    '#978777': '#A58363',
    '#666666': '#737A86',
    '#7C8087': '#737A86',
  };

  function safeHex(value, fallback, mapLegacy = false) {
    if (typeof value !== 'string') return fallback;
    const up = value.toUpperCase();
    if (mapLegacy && LEGACY_COLORS[up]) return LEGACY_COLORS[up];
    return /^#[0-9A-F]{6}$/.test(up) ? up : fallback;
  }

  function nextUnusedColor(usedHexes, order) {
    const used = new Set((usedHexes || []).map(normalizeHex));
    for (const hex of order) {
      if (!used.has(normalizeHex(hex))) return hex;
    }
    return order[(usedHexes || []).length % order.length];
  }

  /* ======================================================================
     DATE HELPERS (all date-only math done in UTC to avoid DST drift)
     ====================================================================== */

  const pad2 = (n) => String(n).padStart(2, '0');

  function isValidDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const y = Number(value.slice(0, 4));
    const m = Number(value.slice(5, 7));
    const d = Number(value.slice(8, 10));
    if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function dateToMs(value) {
    const y = Number(value.slice(0, 4));
    const m = Number(value.slice(5, 7));
    const d = Number(value.slice(8, 10));
    return Date.UTC(y, m - 1, d);
  }

  function msToDate(ms) {
    const dt = new Date(ms);
    return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function addDays(dateStr, days) {
    return msToDate(dateToMs(dateStr) + days * DAY_MS);
  }

  function diffDays(fromDate, toDate) {
    return Math.round((dateToMs(toDate) - dateToMs(fromDate)) / DAY_MS);
  }

  // Optional end date for a multi-day event. A missing/earlier end means "same day".
  function eventEndDate(rowDate, cell) {
    if (!isValidDate(rowDate)) return '';
    const end = cell?.endDate;
    if (!isValidDate(end) || end <= rowDate) return '';
    return diffDays(rowDate, end) + 1 <= MAX_EVENT_DAYS ? end : '';
  }

  function weekdayIndex(dateStr) {
    return new Date(dateToMs(dateStr)).getUTCDay();
  }

  function weekdayShort(dateStr) {
    return WEEKDAYS_SHORT[weekdayIndex(dateStr)];
  }

  function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  // Display date format used for row/ends dates: dd.mm.yy (e.g. 04.01.27).
  function fmtDateShort(dateStr) {
    if (!isValidDate(dateStr)) return 'No date';
    return `${dateStr.slice(8, 10)}.${dateStr.slice(5, 7)}.${dateStr.slice(2, 4)}`;
  }

  // Date + three-letter weekday, e.g. 04.01.27 MON.
  function fmtDateWithDay(dateStr) {
    if (!isValidDate(dateStr)) return 'No date';
    return `${fmtDateShort(dateStr)} ${weekdayShort(dateStr)}`;
  }

  function fmtDayMonth(dateStr) {
    if (!isValidDate(dateStr)) return 'No date';
    const m = Number(dateStr.slice(5, 7)) - 1;
    return `${dateStr.slice(8, 10)} ${MONTHS_SHORT[m]}`;
  }

  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()} · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function daysLabel(n) {
    if (!n) return '0D';
    return `${n > 0 ? '+' : '−'}${Math.abs(n)}D`;
  }

  /* ======================================================================
     AUDIT HELPERS
     ====================================================================== */

  function makeAudit() {
    const u = state.user;
    const t = nowIso();
    return {
      createdAt: t,
      createdBy: u?.id || '',
      createdByUsername: u?.username || '',
      updatedAt: t,
      updatedBy: u?.id || '',
      updatedByUsername: u?.username || '',
    };
  }

  function ensureCreated(obj, user = state.user, at = nowIso()) {
    if (!obj.createdAt) {
      obj.createdAt = at;
      obj.createdBy = user?.id || '';
      obj.createdByUsername = user?.username || '';
    }
  }

  function touchAudit(obj, user = state.user, at = nowIso()) {
    obj.updatedAt = at;
    obj.updatedBy = user?.id || '';
    obj.updatedByUsername = user?.username || '';
  }

  function auditTip(kind, obj, autoVerb = true) {
    const created = !obj.updatedAt || (obj.createdAt && obj.createdAt === obj.updatedAt);
    const verb = autoVerb && created ? 'CREATED' : 'EDITED';
    const at = obj.updatedAt || obj.createdAt || nowIso();
    const id = obj.updatedBy || obj.createdBy || 'unknown';
    const name = obj.updatedByUsername || obj.createdByUsername || 'unknown';
    return `${kind} · ${verb}\n${fmtDateTime(at)}\nBy ${name} · ID ${fmtUserRef(id)}`;
  }

  /* ======================================================================
     DATA ACCESS
     ====================================================================== */

  const getBook = () => state.activeBook;
  const getBookState = () => state.activeBook?.state || null;
  const getProjects = () => state.activeBook?.state.projects || [];

  function getProject(id) {
    return getProjects().find((p) => p.id === id) || null;
  }

  function activeProject() {
    return getProject(state.ui.activeProjectId);
  }

  function getRow(project, rowId) {
    return project?.rows?.find((r) => r.id === rowId) || null;
  }

  function getColumn(project, colId) {
    return project?.columns?.find((c) => c.id === colId) || null;
  }

  const workKey = (rowId, colId) => `${rowId}:${colId}`;

  function parseWorkKey(key) {
    const idx = String(key).indexOf(':');
    if (idx === -1) return { rowId: '', colId: '' };
    return { rowId: key.slice(0, idx), colId: key.slice(idx + 1) };
  }

  function ensureCell(row, colId) {
    if (!row.cells || typeof row.cells !== 'object') row.cells = {};
    let cell = row.cells[colId];
    if (!cell || typeof cell !== 'object') {
      cell = { value: '', endDate: '', done: false, doneAt: '', doneBy: '', doneByUsername: '', predecessors: [], history: [] };
      row.cells[colId] = cell;
    }
    if (!Array.isArray(cell.predecessors)) cell.predecessors = [];
    if (!Array.isArray(cell.history)) cell.history = [];
    if (typeof cell.value !== 'string') cell.value = '';
    if (typeof cell.endDate !== 'string') cell.endDate = '';
    cell.done = cell.done === true;
    if (cell.done) {
      if (typeof cell.doneAt !== 'string') cell.doneAt = '';
      if (typeof cell.doneBy !== 'string') cell.doneBy = '';
      if (typeof cell.doneByUsername !== 'string') cell.doneByUsername = '';
    } else {
      cell.doneAt = '';
      cell.doneBy = '';
      cell.doneByUsername = '';
    }
    return cell;
  }

  function doneCheckSvg() {
    return '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.4 4.8 9.2 10 3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter"/></svg>';
  }

  function doneFlagHTML() {
    return `<span class="done-flag" aria-hidden="true">${doneCheckSvg()}</span>`;
  }

  // Keeps the editor cell's done styling/marker in sync without re-rendering the grid.
  function syncWorkCellDoneDom(cellEl, cell) {
    if (!cellEl) return;
    const done = cell?.done === true && !!(cell?.value || '').trim();
    cellEl.classList.toggle('is-done', done);
    const flag = cellEl.querySelector('.done-flag');
    if (done && !flag) cellEl.insertAdjacentHTML('afterbegin', doneFlagHTML());
    else if (!done && flag) flag.remove();
  }

  function countProjectDone(project) {
    let n = 0;
    for (const r of project?.rows || []) {
      for (const c of Object.values(r.cells || {})) {
        if (c && c.done === true && typeof c.value === 'string' && c.value.trim()) n += 1;
      }
    }
    return n;
  }

  function editorNoteText(project) {
    if (!project) return 'NO PROJECT';
    const rows = project.rows?.length || 0;
    const works = countProjectWorks(project);
    const done = countProjectDone(project);
    return `${rows} ROW${rows === 1 ? '' : 'S'} · ${works} TASK${works === 1 ? '' : 'S'}${done ? ` · ${done} DONE` : ''}`;
  }

  /* ---- Editor cell selection + spreadsheet-style editing ---- */

  function normalizedCellSelection(project) {
    const ref = state.ui.selectedCell;
    if (!ref || !project) {
      if (state.ui.selectedCell) state.ui.selectedCell = null;
      return null;
    }
    if (!['date', 'work', 'ends'].includes(ref.kind) || !getRow(project, ref.rowId)) {
      state.ui.selectedCell = null;
      return null;
    }
    if ((ref.kind === 'work' || ref.kind === 'ends') && !getColumn(project, ref.colId)) {
      state.ui.selectedCell = null;
      return null;
    }
    return ref;
  }

  function cellElForRef(ref) {
    if (!ref) return null;
    const rid = cssEscape(ref.rowId || '');
    if (ref.kind === 'date') return document.querySelector(`#editor-scroll .date-cell[data-row-id="${rid}"]`);
    if (!ref.colId) return null;
    const cid = cssEscape(ref.colId);
    if (ref.kind === 'work') return document.querySelector(`#editor-scroll .work-cell[data-row-id="${rid}"][data-col-id="${cid}"]`);
    if (ref.kind === 'ends') return document.querySelector(`#editor-scroll .ends-cell[data-row-id="${rid}"][data-col-id="${cid}"]`);
    return null;
  }

  function selectCell(kind, rowId, colId = '', { scroll = false } = {}) {
    if (!rowId) return null;
    clearRangeSelection();
    state.ui.selectedCell = { kind, rowId, colId: colId || '' };
    for (const el of $$('#editor-scroll .e-cell.is-selected')) el.classList.remove('is-selected');
    const el = cellElForRef(state.ui.selectedCell);
    if (el) {
      el.classList.add('is-selected');
      if (scroll) {
        try {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch {
          el.scrollIntoView();
        }
      }
    }
    // Keep the Gantt "located" highlight on the selected cell only — never on a previously
    // selected cell (the old cell's ring must disappear when arrow keys move the selection).
    if (kind === 'work' && el) {
      highlightWorkFromEditor(rowId, colId, { scrollBar: true });
    } else {
      clearLocatedCellHighlight();
    }
    return el;
  }

  function clearLocatedCellHighlight() {
    state.ui.locatedWork = null;
    for (const cell of $$('#editor-scroll .work-cell.is-located')) cell.classList.remove('is-located');
    for (const bar of $$('#gantt-scroll .g-bar.is-selected, #gantt-scroll .map-bar.is-selected')) bar.classList.remove('is-selected');
  }

  function clearCellSelection() {
    state.ui.selectedCell = null;
    for (const el of $$('#editor-scroll .e-cell.is-selected')) el.classList.remove('is-selected');
    clearRangeSelection();
    clearLocatedCellHighlight();
  }

  /* ---- Excel-style cell range selection + copy / paste ---- */

  function clearRangeSelection() {
    state.ui.rangeSelection = null;
    for (const el of $$('#editor-scroll .e-cell.is-range-selected')) el.classList.remove('is-range-selected');
  }

  // Visual editor grid columns: 0 = DATE, then for each task column i:
  // 1 + 2*i = TASK column, 2 + 2*i = its ENDS column.
  function gridColumnAt(project, gc) {
    if (!project || !Number.isInteger(gc) || gc < 0) return null;
    if (gc === 0) return { kind: 'date', colId: '', colIndex: -1 };
    const ci = Math.floor((gc - 1) / 2);
    const col = project.columns?.[ci];
    if (!col) return null;
    return { kind: gc % 2 === 1 ? 'work' : 'ends', colId: col.id, colIndex: ci };
  }

  function cellVisualCol(project, kind, colId = '') {
    if (kind === 'date') return 0;
    const ci = project?.columns?.findIndex((c) => c.id === colId) ?? -1;
    if (ci < 0) return -1;
    return kind === 'ends' ? 2 + 2 * ci : 1 + 2 * ci;
  }

  function refForEditorCell(cellEl) {
    const rowId = cellEl?.dataset?.rowId || '';
    if (!rowId) return null;
    if (cellEl.classList.contains('date-cell')) return { kind: 'date', rowId, colId: '' };
    const colId = cellEl.dataset.colId || '';
    if (!colId) return null;
    if (cellEl.classList.contains('ends-cell')) return { kind: 'ends', rowId, colId };
    return { kind: 'work', rowId, colId };
  }

  function cellGridIndex(project, cellEl) {
    const ref = refForEditorCell(cellEl);
    if (!project || !ref) return null;
    const ri = project.rows.findIndex((r) => r.id === ref.rowId);
    if (ri < 0) return null;
    const gc = cellVisualCol(project, ref.kind, ref.colId);
    if (gc < 0) return null;
    return { ri, gc };
  }

  function normalizedRangeSelection(project) {
    const r = state.ui.rangeSelection;
    if (!r || !project || r.projectId !== project.id) return null;
    const maxR = project.rows.length - 1;
    const maxC = 2 * (project.columns?.length || 0);
    const valid = Number.isInteger(r.r0) && Number.isInteger(r.r1) && Number.isInteger(r.c0) && Number.isInteger(r.c1) &&
      r.r0 >= 0 && r.c0 >= 0 && r.r1 <= maxR && r.c1 <= maxC && r.r0 <= r.r1 && r.c0 <= r.c1;
    if (!valid) {
      state.ui.rangeSelection = null;
      return null;
    }
    return r;
  }

  function rangeFromSelectedCell(project) {
    const ref = normalizedCellSelection(project);
    if (!ref) return null;
    const ri = project.rows.findIndex((r) => r.id === ref.rowId);
    const gc = cellVisualCol(project, ref.kind, ref.colId || '');
    if (ri < 0 || gc < 0) return null;
    return { projectId: project.id, r0: ri, r1: ri, c0: gc, c1: gc };
  }

  function applyRangeSelectionDom(project = activeProject()) {
    const range = normalizedRangeSelection(project);
    for (const el of $$('#editor-scroll .e-cell[data-row-id]')) {
      if (el.classList.contains('add-col-cell')) continue;
      const pos = cellGridIndex(project, el);
      const on = !!(range && pos && pos.ri >= range.r0 && pos.ri <= range.r1 && pos.gc >= range.c0 && pos.gc <= range.c1);
      el.classList.toggle('is-range-selected', on);
    }
  }

  function buildCellClipboard(project, range) {
    const width = range.c1 - range.c0 + 1;
    const height = range.r1 - range.r0 + 1;
    const cols = [];
    for (let dc = 0; dc < width; dc += 1) {
      const spec = gridColumnAt(project, range.c0 + dc);
      if (!spec) return null;
      cols.push({ kind: spec.kind, colId: spec.kind === 'date' ? '' : spec.colId });
    }
    const rows = [];
    const workKeys = [];
    for (let dr = 0; dr < height; dr += 1) {
      const row = project.rows[range.r0 + dr];
      if (!row) return null;
      const cells = {};
      for (let dc = 0; dc < width; dc += 1) {
        const spec = cols[dc];
        if (spec.kind === 'date') {
          cells[dc] = { kind: 'date', date: isValidDate(row.date) ? row.date : '' };
        } else if (spec.kind === 'work') {
          const cell = row.cells?.[spec.colId];
          const value = typeof cell?.value === 'string' ? cell.value : '';
          const end = eventEndDate(row.date, cell);
          cells[dc] = {
            kind: 'work',
            value,
            spanDays: end ? diffDays(row.date, end) + 1 : 0,
            preds: (cell?.predecessors || []).map((pr) => ({ key: pr.key, anchor: pr.anchor === 'end' ? 'end' : 'start' })),
          };
          workKeys.push({ dr, dc, key: workKey(row.id, spec.colId) });
        } else {
          const cell = row.cells?.[spec.colId];
          const end = eventEndDate(row.date, cell);
          cells[dc] = { kind: 'ends', spanDays: end ? diffDays(row.date, end) + 1 : 0 };
        }
      }
      rows.push({ date: isValidDate(row.date) ? row.date : '', cells });
    }
    return {
      bookId: state.activeBook?.id || '',
      projectId: project.id,
      width,
      height,
      cols,
      rows,
      workKeys,
    };
  }

  function copySelectionToClipboard() {
    const p = activeProject();
    if (!p) return false;
    const range = normalizedRangeSelection(p) || rangeFromSelectedCell(p);
    if (!range) return false;
    const clip = buildCellClipboard(p, range);
    if (!clip) return false;
    cellClipboard = clip;
    const count = clip.width * clip.height;
    showToast(`Copied ${count} cell${count === 1 ? '' : 's'} (${clip.width}×${clip.height}). Select a destination cell and press Ctrl+V.`);
    return true;
  }

  function pasteEndDateForRow(row, spanDays) {
    if (!isValidDate(row?.date) || spanDays <= 1) return '';
    const days = clamp(Math.round(spanDays), 1, MAX_EVENT_DAYS);
    const end = addDays(row.date, days - 1);
    return end > row.date ? end : '';
  }

  function pasteCellClipboard() {
    const clip = cellClipboard;
    if (!clip) return false;
    if (!ensureCanEdit()) return false;
    const p = activeProject();
    if (!p) return false;
    const ref = normalizedCellSelection(p);
    if (!ref) {
      showToast('Select a destination cell, then press Ctrl+V.');
      return false;
    }
    const anchorRi = p.rows.findIndex((r) => r.id === ref.rowId);
    const anchorGc = cellVisualCol(p, ref.kind, ref.colId || '');
    if (anchorRi < 0 || anchorGc < 0) return false;

    const at = nowIso();
    const user = state.user;
    const height = clip.height;
    const width = clip.width;
    let changed = false;
    const beforePaste = cloneBookState();

    // Expand the destination grid when the copied block runs past its rows or columns.
    const maxGcNeeded = anchorGc + width - 1;
    let columnsAdded = false;
    while (2 * p.columns.length < maxGcNeeded) {
      const used = p.columns.map((c) => c.color);
      const hex = nextUnusedColor(used, COLUMN_ORDER);
      p.columns.push(createColumn(`TASK ${p.columns.length + 1}`, hex, user, at));
      columnsAdded = true;
    }
    if (columnsAdded) {
      renumberProjectColumns(p);
      changed = true;
    }
    while (p.rows.length < anchorRi + height) {
      p.rows.push(createRow(user, '', at));
      changed = true;
    }

    const targetRows = [];
    const rowEmptyBefore = [];
    for (let dr = 0; dr < height; dr += 1) {
      const row = p.rows[anchorRi + dr];
      targetRows.push(row);
      const hasNamed = p.columns.some((c) => String(row.cells?.[c.id]?.value || '').trim().length > 0);
      rowEmptyBefore.push(!hasNamed && !isValidDate(row.date));
    }

    const dateOffset = clip.cols.findIndex((c) => c.kind === 'date');
    const dateAligned = dateOffset >= 0 && gridColumnAt(p, anchorGc + dateOffset)?.kind === 'date';

    // Resolve destination row dates first so pasted multi-day spans use the final row date.
    for (let dr = 0; dr < height; dr += 1) {
      const row = targetRows[dr];
      const snap = clip.rows[dr];
      let nextDate = row.date;
      if (dateAligned) nextDate = isValidDate(snap.date) ? snap.date : '';
      else if (rowEmptyBefore[dr] && isValidDate(snap.date)) nextDate = snap.date;
      if (nextDate === row.date) continue;
      const oldDate = isValidDate(row.date) ? row.date : '';
      row.date = nextDate;
      touchAudit(row, user, at);
      changed = true;
      for (const c of Object.values(row.cells || {})) {
        if (!c || !c.endDate) continue;
        if (!nextDate) {
          c.endDate = '';
          continue;
        }
        const span = oldDate ? diffDays(oldDate, c.endDate) + 1 : diffDays(nextDate, c.endDate) + 1;
        const days = clamp(span, 1, MAX_EVENT_DAYS);
        const shifted = addDays(nextDate, days - 1);
        c.endDate = shifted > nextDate ? shifted : '';
      }
    }

    // Map ancestor links between copied cells onto their new destinations.
    const keyMap = new Map();
    for (const wk of clip.workKeys) {
      const row = targetRows[wk.dr];
      const spec = gridColumnAt(p, anchorGc + wk.dc);
      if (row && spec?.kind === 'work') keyMap.set(wk.key, workKey(row.id, spec.colId));
    }
    const sameProject = clip.bookId === (state.activeBook?.id || '') && clip.projectId === p.id;
    const remapKey = (key) => {
      if (keyMap.has(key)) return keyMap.get(key);
      if (!sameProject) return '';
      const parsed = parseWorkKey(key);
      if (!parsed.rowId || !parsed.colId) return '';
      const sourceRow = getRow(p, parsed.rowId);
      const cell = sourceRow?.cells?.[parsed.colId];
      if (!getColumn(p, parsed.colId) || !cell || !String(cell.value || '').trim()) return '';
      return key;
    };

    for (let dr = 0; dr < height; dr += 1) {
      const row = targetRows[dr];
      const snap = clip.rows[dr];
      for (let dc = 0; dc < width; dc += 1) {
        const src = snap.cells[dc];
        if (!src || src.kind === 'date') continue;
        const spec = gridColumnAt(p, anchorGc + dc);
        if (!spec || spec.kind !== src.kind) continue;
        const col = getColumn(p, spec.colId);
        if (!col) continue;

        if (spec.kind === 'ends') {
          const cell = row.cells?.[col.id];
          if (!cell || !String(cell.value || '').trim()) continue;
          const newEnd = pasteEndDateForRow(row, src.spanDays);
          if ((cell.endDate || '') === newEnd) continue;
          cell.endDate = newEnd;
          touchAudit(cell, user, at);
          pushHistory(cell, 'ends', newEnd ? `End date set to ${fmtDateShort(newEnd)} by paste.` : 'End date cleared by paste.', user, at);
          changed = true;
          continue;
        }

        const targetCell = row.cells?.[col.id];
        const newValue = src.value;
        if (!newValue.trim()) {
          // Pasting an empty cell clears the destination, like a spreadsheet.
          if (!targetCell) continue;
          const oldVal = String(targetCell.value || '').trim();
          const hadData = oldVal || targetCell.done || (targetCell.predecessors || []).length || targetCell.endDate;
          if (!hadData) continue;
          if (oldVal) cleanupCellLinks(p, row, col, targetCell, user, at);
          pushHistory(targetCell, 'cleared', oldVal ? `Cleared by paste (was “${truncate(oldVal, 40)}”).` : 'Cleared by paste.', user, at);
          targetCell.value = '';
          targetCell.endDate = '';
          targetCell.predecessors = [];
          targetCell.done = false;
          targetCell.doneAt = '';
          targetCell.doneBy = '';
          targetCell.doneByUsername = '';
          touchAudit(targetCell, user, at);
          changed = true;
          continue;
        }

        const cell = ensureCell(row, col.id);
        const oldVal = String(cell.value || '');
        const oldEnd = cell.endDate || '';
        const oldPredSig = JSON.stringify((cell.predecessors || []).map((pr) => ({ k: pr.key, a: pr.anchor === 'end' ? 'end' : 'start' })));
        const newEnd = pasteEndDateForRow(row, src.spanDays);
        const newPreds = [];
        const seen = new Set();
        const selfKey = workKey(row.id, col.id);
        for (const pr of src.preds || []) {
          const tk = remapKey(pr.key);
          if (!tk || tk === selfKey || seen.has(tk)) continue;
          seen.add(tk);
          newPreds.push({
            key: tk,
            anchor: pr.anchor === 'end' ? 'end' : 'start',
            addedAt: at,
            addedBy: user.id,
            addedByUsername: user.username,
          });
        }
        const newPredSig = JSON.stringify(newPreds.map((pr) => ({ k: pr.key, a: pr.anchor })));
        const valueChanged = oldVal !== newValue;
        const endChanged = oldEnd !== newEnd;
        const predsChanged = oldPredSig !== newPredSig;
        const doneWas = cell.done === true;
        if (!valueChanged && !endChanged && !predsChanged && !doneWas) continue;

        ensureCreated(cell, user, at);
        cell.value = newValue;
        cell.endDate = newEnd;
        cell.done = false;
        cell.doneAt = '';
        cell.doneBy = '';
        cell.doneByUsername = '';
        cell.predecessors = newPreds;
        touchAudit(cell, user, at);
        let action = 'updated';
        let detail = 'Updated by paste.';
        if (!oldVal.trim()) {
          action = 'created';
          detail = `Pasted event “${truncate(newValue.trim(), 48)}”.`;
        } else if (valueChanged) {
          action = 'renamed';
          detail = `Pasted “${truncate(newValue.trim(), 40)}” over “${truncate(oldVal.trim(), 40)}”.`;
        } else if (endChanged) {
          action = 'ends';
          detail = newEnd ? `End date set to ${fmtDateShort(newEnd)} by paste.` : 'End date cleared by paste.';
        } else if (predsChanged) {
          action = 'updated';
          detail = 'Ancestors updated by paste.';
        } else if (doneWas) {
          action = 'reopened';
          detail = 'Reopened by paste.';
        }
        pushHistory(cell, action, detail, user, at);
        changed = true;
      }
    }

    state.ui.rangeSelection = {
      projectId: p.id,
      r0: anchorRi,
      r1: Math.min(p.rows.length - 1, anchorRi + height - 1),
      c0: anchorGc,
      c1: Math.min(2 * p.columns.length, anchorGc + width - 1),
    };
    state.ui.selectedCell = { kind: ref.kind, rowId: ref.rowId, colId: ref.colId || '' };
    closePopover({ runCancel: false });
    closeTabMenu();
    hideTooltip();
    renderEditor({ resetScroll: false });
    renderGantt({ preserveScroll: true });
    if (ref.kind === 'work') highlightWorkFromEditor(ref.rowId, ref.colId, { scrollBar: true });
    else clearLocatedCellHighlight();
    if (changed) {
      pushUndo('paste', beforePaste);
      markDirty();
    }
    const count = width * height;
    showToast(changed ? `Pasted ${count} cell${count === 1 ? '' : 's'} (${width}×${height}).` : 'Clipboard pasted — no changes.');
    return true;
  }

  /* ---- Undo, cut, and delete-contents ---- */

  function cloneBookState() {
    const s = getBookState();
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }

  function pushUndo(label = 'change', state = null) {
    const book = getBook();
    if (!book || isReadOnly()) return;
    const snapshot = state || cloneBookState();
    if (!snapshot) return;
    const stack = undoStacks.get(book.id) || [];
    stack.push({ label, state: snapshot });
    if (stack.length > UNDO_LIMIT) stack.shift();
    undoStacks.set(book.id, stack);
  }

  function clearUndoForBook(bookId) {
    if (bookId) undoStacks.delete(bookId);
  }

  function undoLastAction() {
    if (!ensureCanEdit()) return false;
    const book = getBook();
    if (!book) return false;
    const stack = undoStacks.get(book.id);
    if (!stack || !stack.length) {
      showToast('Nothing to undo.');
      return false;
    }
    const entry = stack.pop();
    activeEditUndo = null;
    closePopover({ runCancel: false });
    closeTabMenu();
    closeMobileSheets();
    hideTooltip();
    book.state = entry.state;
    const projects = getProjects();
    if (!projects.some((p) => p.id === state.ui.activeProjectId)) {
      state.ui.activeProjectId = projects[0]?.id || null;
    }
    state.ui.selectedCell = null;
    state.ui.rangeSelection = null;
    state.ui.locatedWork = null;
    state.ui.ganttSelected = state.ui.ganttSelected.filter((id) => projects.some((p) => p.id === id));
    if (!projects.length) state.ui.ganttMode = 'tab';
    renderTabs();
    renderEditor({ resetScroll: false });
    renderGantt({ preserveScroll: true });
    markDirty();
    showToast('Undid last change.');
    return true;
  }

  function clearCellsInRange(project, range, { undoLabel = 'clear' } = {}) {
    if (!project || !range) return { changed: false, count: 0 };
    if (!ensureCanEdit()) return { changed: false, count: 0, denied: true };
    const before = cloneBookState();
    const at = nowIso();
    const user = state.user;
    let count = 0;

    for (let ri = range.r0; ri <= range.r1; ri += 1) {
      const row = project.rows[ri];
      if (!row) continue;
      // Clear TASK / ENDS cells first so a same-row DATE clear does not log reschedule
      // entries for tasks that are also being cleared.
      for (let gc = range.c0; gc <= range.c1; gc += 1) {
        const spec = gridColumnAt(project, gc);
        if (!spec || spec.kind === 'date') continue;
        const col = getColumn(project, spec.colId);
        if (!col) continue;
        const cell = row.cells?.[col.id];

        if (spec.kind === 'ends') {
          if (!cell) continue;
          if (!cell.endDate && !eventEndDate(row.date, cell)) continue;
          ensureCreated(cell, user, at);
          cell.endDate = '';
          pushHistory(cell, 'ends', 'End date cleared; event ends on its start date.', user, at);
          touchAudit(cell, user, at);
          count += 1;
          continue;
        }

        if (!cell) continue;
        const oldVal = String(cell.value || '').trim();
        const hadData = oldVal || cell.endDate || cell.done || (cell.predecessors || []).length;
        if (!hadData) continue;
        if (oldVal || (cell.predecessors || []).length) cleanupCellLinks(project, row, col, cell, user, at);
        ensureCreated(cell, user, at);
        pushHistory(cell, 'cleared', oldVal ? `Event cleared (was “${truncate(oldVal, 48)}”).` : 'Cell cleared.', user, at);
        cell.value = '';
        cell.endDate = '';
        cell.predecessors = [];
        cell.done = false;
        cell.doneAt = '';
        cell.doneBy = '';
        cell.doneByUsername = '';
        touchAudit(cell, user, at);
        count += 1;
      }

      // DATE column (visual column 0) clears the row date and ends multi-day spans.
      if (range.c0 === 0 && isValidDate(row.date)) {
        const oldDate = row.date;
        for (const col of project.columns) {
          if (!hasWork(row, col.id)) continue;
          const cell = row.cells[col.id];
          if (!cell) continue;
          cell.endDate = '';
          pushHistory(cell, 'rescheduled', `Start date cleared (was ${fmtDateShort(oldDate)}); event is now undated.`, user, at);
          touchAudit(cell, user, at);
        }
        row.date = '';
        touchAudit(row, user, at);
        count += 1;
      }
    }

    const changed = count > 0;
    if (changed) pushUndo(undoLabel, before);
    return { changed, count };
  }

  function refreshAfterClear(result, { toastText = '' } = {}) {
    if (!result.changed) return;
    closePopover({ runCancel: false });
    hideTooltip();
    renderEditor({ resetScroll: false });
    renderGantt({ preserveScroll: true });
    clearLocatedCellHighlight();
    markDirty();
    if (toastText) showToast(toastText);
  }

  function deleteSelectedContents() {
    const p = activeProject();
    if (!p) return false;
    const range = normalizedRangeSelection(p) || rangeFromSelectedCell(p);
    if (!range) return false;
    if (isReadOnly()) {
      ensureCanEdit();
      return true;
    }
    const res = clearCellsInRange(p, range, { undoLabel: 'delete' });
    if (res.changed) {
      const msg = res.count === 1 ? 'Cell contents deleted.' : `Deleted contents of ${res.count} cells.`;
      refreshAfterClear(res, { toastText: msg });
    }
    return true;
  }

  function cutSelectionToClipboard() {
    if (!ensureCanEdit()) return false;
    const p = activeProject();
    if (!p) return false;
    const range = normalizedRangeSelection(p) || rangeFromSelectedCell(p);
    if (!range) return false;
    const clip = buildCellClipboard(p, range);
    if (!clip) return false;
    cellClipboard = clip;
    const res = clearCellsInRange(p, range, { undoLabel: 'cut' });
    refreshAfterClear(res);
    const count = clip.width * clip.height;
    showToast(`Cut ${count} cell${count === 1 ? '' : 's'} (${clip.width}×${clip.height}). Select a destination cell and press Ctrl+V.`);
    return true;
  }

  function isTextEntryTarget(t) {
    if (!(t instanceof Element)) return false;
    if (t.matches('[data-work-input]') && !t.closest('.work-cell.is-editing')) return false;
    if (t.matches('textarea, select, [contenteditable="true"]')) return true;
    if (!t.matches('input')) return false;
    const type = String(t.getAttribute('type') || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color'].includes(type);
  }

  function cellOrderForProject(project) {
    const order = [{ kind: 'date', colId: '' }];
    for (const c of project.columns || []) {
      order.push({ kind: 'work', colId: c.id });
      order.push({ kind: 'ends', colId: c.id });
    }
    return order;
  }

  // Insert an empty row directly after afterRowId (or at the bottom when it is absent),
  // then optionally select the matching cell in the new row.
  function addEmptyRow(project, afterRowId = '', { selectKind = '', selectColId = '' } = {}) {
    if (!ensureCanEdit()) return null;
    const before = cloneBookState();
    const idx = afterRowId ? project.rows.findIndex((r) => r.id === afterRowId) : -1;
    const row = createRow(state.user);
    project.rows.splice(idx >= 0 ? idx + 1 : project.rows.length, 0, row);
    pushUndo('add row', before);
    renderEditor();
    markDirty();
    if (selectKind) {
      selectCell(selectKind, row.id, selectColId || '', { scroll: true });
    }
    return row;
  }

  function navigateCellSelection(direction) {
    const p = activeProject();
    const ref = normalizedCellSelection(p);
    if (!p || !ref) return false;
    const ri = p.rows.findIndex((r) => r.id === ref.rowId);
    if (ri < 0) return false;
    const order = cellOrderForProject(p);
    const ci = order.findIndex((c) => c.kind === ref.kind && (c.colId || '') === (ref.colId || ''));
    if (ci < 0) return false;
    // Down from the last row appends a fresh row and keeps the same column selected.
    if (direction === 'down' && ri === p.rows.length - 1) {
      if (isReadOnly()) return false;
      return !!addEmptyRow(p, ref.rowId, { selectKind: ref.kind, selectColId: ref.colId || '' });
    }
    let nr = ri;
    let nc = ci;
    if (direction === 'up') {
      nr = Math.max(0, ri - 1);
    } else if (direction === 'down') {
      nr = Math.min(p.rows.length - 1, ri + 1);
    } else if (direction === 'left') {
      nc = ci - 1;
      if (nc < 0) {
        if (ri > 0) {
          nr = ri - 1;
          nc = order.length - 1;
        } else {
          nc = 0;
        }
      }
    } else if (direction === 'right') {
      nc = ci + 1;
      if (nc >= order.length) {
        if (ri < p.rows.length - 1) {
          nr = ri + 1;
          nc = 0;
        } else {
          nc = order.length - 1;
        }
      }
    } else {
      return false;
    }
    if (nr === ri && nc === ci) return false;
    const target = order[nc];
    const row = p.rows[nr];
    if (!target || !row) return false;
    selectCell(target.kind, row.id, target.colId, { scroll: true });
    return true;
  }

  function selectCellBelow(rowId, colId) {
    const p = activeProject();
    if (!p) return;
    const idx = p.rows.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    const next = p.rows[idx + 1];
    if (next) {
      selectCell('work', next.id, colId, { scroll: true });
      return;
    }
    if (isReadOnly()) {
      selectCell('work', rowId, colId);
      return;
    }
    // Enter on the last row commits and creates a new row directly below.
    addEmptyRow(p, rowId, { selectKind: 'work', selectColId: colId });
  }

  function enterWorkCellEdit(cellEl) {
    if (!cellEl) return false;
    if (!ensureCanEdit()) return false;
    const p = activeProject();
    if (!p) return false;
    const rowId = cellEl.dataset.rowId;
    const colId = cellEl.dataset.colId;
    if (!getRow(p, rowId) || !getColumn(p, colId)) return false;
    const input = cellEl.querySelector('[data-work-input]');
    if (!input) return false;
    const prev = $('#editor-scroll .work-cell.is-editing');
    if (prev && prev !== cellEl) {
      const prevInput = prev.querySelector('[data-work-input]');
      if (prevInput) prevInput.blur();
    }
    selectCell('work', rowId, colId, { scroll: false });
    activeEditUndo = { input, state: cloneBookState(), changed: false };
    cellEl.classList.add('is-editing');
    input.removeAttribute('readonly');
    input.setAttribute('aria-readonly', 'false');
    input.setAttribute('tabindex', '0');
    input.focus({ preventScroll: true });
    const end = input.value.length;
    try {
      input.setSelectionRange(end, end);
    } catch {
      /* ignore */
    }
    try {
      input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      /* ignore */
    }
    return true;
  }

  function exitWorkCellEdit(input) {
    if (!input) return;
    const pendingEdit = activeEditUndo && activeEditUndo.input === input ? activeEditUndo : null;
    if (pendingEdit) {
      activeEditUndo = null;
      if (pendingEdit.changed) pushUndo('cell edit', pendingEdit.state);
    }
    const cellEl = input.closest?.('.work-cell');
    if (!cellEl) return;
    cellEl.classList.remove('is-editing');
    input.setAttribute('readonly', '');
    input.setAttribute('tabindex', '-1');
    input.setAttribute('aria-readonly', isReadOnly() ? 'true' : 'false');
  }

  function editSelectedCell() {
    const p = activeProject();
    const ref = normalizedCellSelection(p);
    if (!p || !ref) return;
    if (ref.kind === 'work') {
      const el = cellElForRef(ref);
      if (el) enterWorkCellEdit(el);
      return;
    }
    if (!ensureCanEdit()) return;
    const el = cellElForRef(ref);
    if (ref.kind === 'date') {
      toggleDatePicker(ref.rowId, el || document.body);
    } else if (ref.kind === 'ends') {
      toggleDatePicker(ref.rowId, el || document.body, { endColId: ref.colId });
    }
  }

  function datePickerOpenForKey(rowId, endColId = '') {
    const key = endColId ? `edp:${rowId}:${endColId}` : `dp:${rowId}`;
    return !!popover && popover.type === 'datepicker' && popover.key === key;
  }

  function openDatePickerFromSelection(kind, rowId, colId) {
    if (isReadOnly()) return;
    const endColId = kind === 'ends' ? colId || '' : '';
    if (datePickerOpenForKey(rowId, endColId)) return;
    editSelectedCell();
  }

  function handleEditorCellPointer(cellEl) {
    if (!cellEl) return;
    let kind = '';
    let colId = '';
    if (cellEl.classList.contains('date-cell')) kind = 'date';
    else if (cellEl.classList.contains('ends-cell')) {
      kind = 'ends';
      colId = cellEl.dataset.colId || '';
    } else if (cellEl.classList.contains('work-cell')) {
      kind = 'work';
      colId = cellEl.dataset.colId || '';
    }
    if (!kind) return;
    const rowId = cellEl.dataset.rowId;
    const prev = state.ui.selectedCell;
    const wasSelected = !!prev && prev.kind === kind && prev.rowId === rowId && (prev.colId || '') === colId;
    selectCell(kind, rowId, colId, { scroll: false });
    // Dates open their calendar on a single click.
    if (kind === 'date' || kind === 'ends') {
      openDatePickerFromSelection(kind, rowId, colId);
      return;
    }
    // On touch screens a second tap on the selected task cell opens the editor (desktop uses Enter / double-click).
    if (isMobileUi() && wasSelected && !cellEl.classList.contains('is-editing')) editSelectedCell();
  }

  function cellValue(row, colId) {
    const c = row?.cells?.[colId];
    return c && typeof c.value === 'string' ? c.value : '';
  }

  function hasWork(row, colId) {
    return cellValue(row, colId).trim().length > 0;
  }

  function countRowWorks(row) {
    if (!row || !row.cells) return 0;
    let n = 0;
    for (const c of Object.values(row.cells)) {
      if (c && typeof c.value === 'string' && c.value.trim()) n += 1;
    }
    return n;
  }

  function rowHasWorks(project, row) {
    return project.columns.some((c) => hasWork(row, c.id));
  }

  function countProjectWorks(project) {
    let n = 0;
    for (const r of project.rows || []) n += countRowWorks(r);
    return n;
  }

  function countUnscheduledWorks(project) {
    let n = 0;
    for (const r of project.rows || []) {
      if (isValidDate(r.date)) continue;
      n += countRowWorks(r);
    }
    return n;
  }

  function createHistoryEntry(action, detail, user = state.user, at = nowIso()) {
    return {
      id: uid('h'),
      action,
      detail,
      at,
      by: user?.id || '',
      byUsername: user?.username || '',
    };
  }

  function pushHistory(target, action, detail, user = state.user, at = nowIso()) {
    if (!Array.isArray(target.history)) target.history = [];
    const entry = createHistoryEntry(action, detail, user, at);
    target.history.push(entry);
    return entry;
  }

  // Older audit entries used "work column(s)"; keep history wording aligned with Task columns.
  function modernizeAuditWording(text) {
    return String(text)
      .replace(/\bwork columns\b/gi, (m) => (m[0] === 'W' ? 'Task columns' : 'task columns'))
      .replace(/\bwork column\b/gi, (m) => (m[0] === 'W' ? 'Task column' : 'task column'));
  }

  // Migrates legacy predecessor-only entries into a unified event history.
  function normalizeEventHistory(list, fallback = {}) {
    const out = (Array.isArray(list) ? list : [])
      .filter((h) => h && typeof h === 'object')
      .map((h) => {
        let action = typeof h.action === 'string' && h.action ? h.action : 'updated';
        let detail = typeof h.detail === 'string' ? modernizeAuditWording(h.detail) : '';
        const predLabel = typeof h.predLabel === 'string' ? h.predLabel : '';
        if (action === 'added' || action === 'removed') {
          const removed = action === 'removed';
          action = removed ? 'predecessor-removed' : 'predecessor-added';
          if (!detail) detail = `${removed ? 'Ancestor removed' : 'Ancestor added'}${predLabel ? ` · ${predLabel}` : ''}.`;
        }
        return {
          id: h.id || uid('h'),
          action,
          detail,
          predKey: typeof h.predKey === 'string' ? h.predKey : '',
          predLabel,
          at: h.at || '',
          by: h.by || '',
          byUsername: h.byUsername || '',
        };
      });
    const value = String(fallback.value || '').trim();
    if (value && !out.some((h) => h.action === 'created')) {
      const at = fallback.createdAt || out[0]?.at || nowIso();
      out.unshift({
        id: uid('h'),
        action: 'created',
        detail: `Event “${truncate(value, 48)}” created.`,
        predKey: '',
        predLabel: '',
        at,
        by: fallback.createdBy || '',
        byUsername: fallback.createdByUsername || '',
      });
    }
    return out;
  }

  function normalizeItemHistory(list, fallback) {
    const out = (Array.isArray(list) ? list : [])
      .filter((h) => h && typeof h === 'object')
      .map((h) => ({
        id: h.id || uid('h'),
        action: typeof h.action === 'string' ? h.action : 'updated',
        detail: typeof h.detail === 'string' ? modernizeAuditWording(h.detail) : 'Updated.',
        at: h.at || fallback.at,
        by: h.by || fallback.by,
        byUsername: h.byUsername || fallback.byUsername,
      }));
    if (!out.length) {
      out.push({
        id: uid('h'),
        action: 'created',
        detail: fallback.detail,
        at: fallback.at,
        by: fallback.by,
        byUsername: fallback.byUsername,
      });
    }
    return out;
  }

  function createColumn(name, color, user = state.user, at = nowIso(), width = 200) {
    return {
      id: uid('c'),
      name,
      color,
      width: clamp(Number(width) || 200, 120, 480),
      ...makeAuditWith(user, at),
      history: [createHistoryEntry('created', `Task column “${name}” created.`, user, at)],
    };
  }

  function renumberProjectColumns(project) {
    if (!project || !Array.isArray(project.columns)) return;
    project.columns.forEach((col, i) => {
      col.name = `TASK ${i + 1}`;
    });
  }

  function createRow(user = state.user, date = '', at = nowIso()) {
    return {
      id: uid('r'),
      date,
      cells: {},
      ...makeAuditWith(user, at),
    };
  }

  function makeAuditWith(user, at) {
    return {
      createdAt: at,
      createdBy: user?.id || '',
      createdByUsername: user?.username || '',
      updatedAt: at,
      updatedBy: user?.id || '',
      updatedByUsername: user?.username || '',
    };
  }

  function makeProject(name, color, { columnCount = 3, rowCount = 6 } = {}) {
    const at = nowIso();
    const used = [];
    const columns = [];
    for (let i = 1; i <= columnCount; i += 1) {
      const hex = nextUnusedColor(used, COLUMN_ORDER);
      used.push(hex);
      columns.push(createColumn(`TASK ${i}`, hex, state.user, at));
    }
    const rows = Array.from({ length: rowCount }, () => createRow(state.user, '', at));
    return {
      id: uid('p'),
      name,
      color,
      dateWidth: 124,
      endsWidth: 88,
      tabWidth: 0,
      ...makeAuditWith(state.user, at),
      history: [createHistoryEntry('created', `Project “${name}” created with ${columnCount} task columns and ${rowCount} empty rows.`, state.user, at)],
      columns,
      rows,
    };
  }

  function normalizeBookState(raw, user) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const at = nowIso();
    const projects = (Array.isArray(source.projects) ? source.projects : []).map((p, pi) => {
      const base = p && typeof p === 'object' ? p : {};
      const project = {
        id: typeof base.id === 'string' && base.id ? base.id : uid('p'),
        name: typeof base.name === 'string' && base.name.trim() ? base.name.slice(0, 60) : `Project ${pi + 1}`,
        color: safeHex(base.color, TAB_ORDER[pi % TAB_ORDER.length], true),
        dateWidth: clamp(Number(base.dateWidth) || 124, 100, 320),
        endsWidth: clamp(Number(base.endsWidth) || 88, 78, 98),
        tabWidth: Number(base.tabWidth) > 0 ? clamp(Math.round(Number(base.tabWidth)), TAB_MIN_W, TAB_MAX_W) : 0,
        createdAt: base.createdAt || at,
        createdBy: base.createdBy || user?.id || '',
        createdByUsername: base.createdByUsername || user?.username || '',
        updatedAt: base.updatedAt || base.createdAt || at,
        updatedBy: base.updatedBy || user?.id || '',
        updatedByUsername: base.updatedByUsername || user?.username || '',
        columns: [],
        rows: [],
      };
      project.history = normalizeItemHistory(base.history, {
        detail: `Project “${project.name}” created.`,
        at: project.createdAt,
        by: project.createdBy,
        byUsername: project.createdByUsername,
      });
      let cols = Array.isArray(base.columns) ? base.columns : [];
      if (!cols.length) cols = [{ id: uid('c'), color: COLUMN_ORDER[0] }];
      project.columns = cols.map((c, ci) => {
        const col = c && typeof c === 'object' ? c : {};
        const colName = `TASK ${ci + 1}`;
        const column = {
          id: typeof col.id === 'string' && col.id ? col.id : uid('c'),
          name: colName,
          color: safeHex(col.color, COLUMN_ORDER[ci % COLUMN_ORDER.length], true),
          width: clamp(Number(col.width) || 200, 120, 480),
          createdAt: col.createdAt || at,
          createdBy: col.createdBy || user?.id || '',
          createdByUsername: col.createdByUsername || user?.username || '',
          updatedAt: col.updatedAt || col.createdAt || at,
          updatedBy: col.updatedBy || user?.id || '',
          updatedByUsername: col.updatedByUsername || user?.username || '',
        };
        column.history = normalizeItemHistory(col.history, {
          detail: `Task column “${column.name}” created.`,
          at: column.createdAt,
          by: column.createdBy,
          byUsername: column.createdByUsername,
        });
        return column;
      });
      const colIds = new Set(project.columns.map((c) => c.id));
      let rows = Array.isArray(base.rows) ? base.rows : [];
      if (!rows.length) rows = [createRow(user, '', at)];
      project.rows = rows.map((r) => {
        const src = r && typeof r === 'object' ? r : {};
        const row = {
          id: typeof src.id === 'string' && src.id ? src.id : uid('r'),
          date: isValidDate(src.date) ? src.date : '',
          cells: {},
          createdAt: src.createdAt || at,
          createdBy: src.createdBy || user?.id || '',
          createdByUsername: src.createdByUsername || user?.username || '',
          updatedAt: src.updatedAt || src.createdAt || at,
          updatedBy: src.updatedBy || user?.id || '',
          updatedByUsername: src.updatedByUsername || user?.username || '',
        };
        const srcCells = src.cells && typeof src.cells === 'object' ? src.cells : {};
        for (const [colId, c] of Object.entries(srcCells)) {
          if (!colIds.has(colId) || !c || typeof c !== 'object') continue;
          const rawValue = typeof c.value === 'string' ? c.value : '';
          const rawEnd = row.date && isValidDate(c.endDate) ? c.endDate : '';
          const endDate = rawEnd && rawEnd > row.date && diffDays(row.date, rawEnd) + 1 <= MAX_EVENT_DAYS ? rawEnd : '';
          const done = c.done === true && !!rawValue.trim();
          row.cells[colId] = {
            value: rawValue,
            endDate,
            done,
            doneAt: done && typeof c.doneAt === 'string' ? c.doneAt : '',
            doneBy: done && typeof c.doneBy === 'string' ? c.doneBy : '',
            doneByUsername: done && typeof c.doneByUsername === 'string' ? c.doneByUsername : '',
            createdAt: c.createdAt || '',
            createdBy: c.createdBy || '',
            createdByUsername: c.createdByUsername || '',
            updatedAt: c.updatedAt || '',
            updatedBy: c.updatedBy || '',
            updatedByUsername: c.updatedByUsername || '',
            predecessors: (Array.isArray(c.predecessors) ? c.predecessors : [])
              .filter((pr) => pr && typeof pr.key === 'string')
              .map((pr) => ({
                key: pr.key,
                anchor: pr.anchor === 'end' ? 'end' : 'start',
                addedAt: pr.addedAt || '',
                addedBy: pr.addedBy || '',
                addedByUsername: pr.addedByUsername || '',
              })),
            history: normalizeEventHistory(c.history, {
              value: rawValue,
              createdAt: c.createdAt || '',
              createdBy: c.createdBy || '',
              createdByUsername: c.createdByUsername || '',
            }),
          };
        }
        return row;
      });
      return project;
    });

    const removalLog = (Array.isArray(source.removalLog) ? source.removalLog : [])
      .filter((e) => e && typeof e === 'object')
      .map((e) => ({ ...e }));

    return { version: 1, projects, removalLog };
  }

  function initUiForBook(bookId = '') {
    const previousFrac = state.ui.splitFrac;
    const ui = createEmptyUi();
    ui.splitFrac = previousFrac;
    const projects = getProjects();
    ui.activeProjectId = projects[0]?.id || null;
    try {
      const axisW = Number(localStorage.getItem('spt.ganttAxisW'));
      if (Number.isFinite(axisW) && axisW >= 150 && axisW <= 420) ui.ganttAxisW = axisW;
      if (bookId) {
        const stored = JSON.parse(localStorage.getItem(`spt.ganttRows.${bookId}`) || '{}');
        if (stored && typeof stored === 'object') {
          for (const [k, v] of Object.entries(stored)) {
            const n = Number(v);
            if (Number.isFinite(n)) ui.ganttRowHeights[k] = clamp(n, GANTT_ROW_MIN_H, GANTT_ROW_MAX_H);
          }
        }
      }
    } catch {
      /* ignore */
    }
    state.ui = ui;
  }

  function effectiveGanttProjects() {
    const projects = getProjects();
    const ui = state.ui;
    if (ui.ganttMode === 'all') return projects.slice();
    // In TAB view, an explicit selection (one or more chips) stays pinned even when
    // the editor switches tabs; with no selection, the chart follows the active tab.
    if (ui.ganttSelected.length) {
      const ids = new Set(ui.ganttSelected);
      const selected = projects.filter((p) => ids.has(p.id));
      if (selected.length) return selected;
    }
    const active = activeProject();
    return active ? [active] : [];
  }

  function nextProjectName() {
    const names = new Set(getProjects().map((p) => p.name.trim().toLowerCase()));
    let n = getProjects().length + 1;
    while (names.has(`project ${n}`.toLowerCase())) n += 1;
    return `Project ${n}`;
  }

  function nextColumnNumber(project) {
    let max = 0;
    for (const c of project.columns) {
      const m = /^(?:work|task)\s+(\d+)$/i.exec(c.name.trim());
      if (m) max = Math.max(max, Number(m[1]));
    }
    return max + 1;
  }

  /* ======================================================================
     API + AUTH + SAVE
     ====================================================================== */

  async function api(path, { method = 'GET', body, keepalive = false } = {}) {
    const opts = { method, keepalive };
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch {
      const err = new Error('Cannot reach the local server. Is it still running?');
      err.status = 0;
      throw err;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function currentSaveChip() {
    const label = SAVE_LABELS[state.saveStatus] || SAVE_LABELS.saved;
    return `<button type="button" class="save-chip tab-menu-item" data-save-chip data-action="retry-save" data-state="${state.saveStatus}" title="${escAttr(SAVE_TITLES[state.saveStatus] || '')}"><span class="save-dot" aria-hidden="true"></span><span class="save-label">${label}</span></button>`;
  }

  function updateSaveChip() {
    const label = SAVE_LABELS[state.saveStatus] || SAVE_LABELS.saved;
    $$('[data-save-chip]').forEach((el) => {
      el.dataset.state = state.saveStatus;
      el.title = SAVE_TITLES[state.saveStatus] || '';
      el.innerHTML = `<span class="save-dot" aria-hidden="true"></span><span class="save-label">${label}</span>`;
    });
    const trigger = $('#tab-menu-trigger');
    if (trigger) trigger.dataset.state = state.saveStatus;
  }

  function resetSaveTracking() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    saveInFlight = null;
    dataVersion = 0;
    savedVersion = 0;
    saveErrorFatal = false;
    state.saveStatus = isLocalDemo() ? 'local' : isReadOnly() ? 'readonly' : 'saved';
  }

  function markDirty() {
    if (isReadOnly()) return;
    dataVersion += 1;
    saveErrorFatal = false;
    state.saveStatus = 'dirty';
    updateSaveChip();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushSave();
    }, 450);
  }

  async function flushSave({ keepalive = false } = {}) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const book = state.activeBook;
    if (!book) return;
    if (isLocalDemo()) {
      // Public demo: persist edits to this browser only (localStorage), never to Supabase.
      const versionAtStart = dataVersion;
      const payloadState = { version: 1, projects: book.state.projects, removalLog: book.state.removalLog };
      state.saveStatus = 'saving';
      updateSaveChip();
      if (!writeDemoDraft(book.id, payloadState, book.name)) {
        state.saveStatus = 'error';
        updateSaveChip();
        showToast('Could not store the demo changes in this browser.');
        return;
      }
      savedVersion = versionAtStart;
      if (dataVersion > savedVersion) {
        state.saveStatus = 'dirty';
        updateSaveChip();
        saveTimer = setTimeout(() => {
          saveTimer = null;
          flushSave();
        }, 60);
      } else {
        state.saveStatus = 'local';
        updateSaveChip();
      }
      return;
    }
    if (saveInFlight) {
      if (keepalive) saveKeepalive();
      return saveInFlight;
    }
    const versionAtStart = dataVersion;
    state.saveStatus = 'saving';
    updateSaveChip();
    const payload = {
      state: {
        version: 1,
        projects: book.state.projects,
        removalLog: book.state.removalLog,
      },
    };
    const request = (async () => {
      if (isCloud()) {
        const result = await cloud().saveBook(book.id, payload.state, book.version || 1, { keepalive });
        return { updatedAt: result.updatedAt, version: result.version };
      }
      const res = await fetch(`/api/books/${encodeURIComponent(book.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (!res.ok) {
        const err = new Error((data && data.error) || `Save failed (${res.status}).`);
        err.status = res.status;
        throw err;
      }
      return data;
    })();

    saveInFlight = request;
    try {
      const data = await request;
      if (state.activeBook === book) {
        savedVersion = versionAtStart;
        if (data && data.updatedAt) book.updatedAt = data.updatedAt;
        if (data && data.version) book.version = data.version;
        if (dataVersion > savedVersion) {
          state.saveStatus = 'dirty';
          updateSaveChip();
          if (saveTimer) clearTimeout(saveTimer);
          saveTimer = setTimeout(() => {
            saveTimer = null;
            flushSave();
          }, 60);
        } else {
          state.saveStatus = 'saved';
          updateSaveChip();
        }
      }
    } catch (err) {
      if (state.activeBook === book) {
        if (err.status === 401) {
          handleSessionLost();
        } else {
          if (err.status === 409 || err.status === 403) {
            // Conflict or lost edit access: retrying the same save cannot succeed,
            // so let the user leave the book instead of trapping them on an error.
            saveErrorFatal = true;
            showToast(err.message || 'Could not save this book.');
          }
          state.saveStatus = 'error';
          updateSaveChip();
        }
      }
    } finally {
      if (saveInFlight === request) saveInFlight = null;
    }
  }

  // Used before leaving a book or logging out: waits for any in-flight save and then
  // keeps flushing until the very latest edit (including edits made mid-save) is stored.
  async function saveAllNow() {
    for (let guard = 0; guard < 12; guard += 1) {
      if (!state.activeBook) return;
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (dataVersion <= savedVersion) {
        if (state.saveStatus === 'error') return;
        if (!saveInFlight) return;
        await saveInFlight.catch(() => {});
        continue;
      }
      if (saveInFlight) {
        await saveInFlight.catch(() => {});
        if (state.saveStatus === 'error') return;
        continue;
      }
      await flushSave();
      if (state.saveStatus === 'error') return;
    }
  }

  function saveKeepalive() {
    const book = state.activeBook;
    if (!book || dataVersion <= savedVersion || isReadOnly()) return;
    const payloadState = {
      version: 1,
      projects: book.state.projects,
      removalLog: book.state.removalLog,
    };
    if (isLocalDemo()) {
      writeDemoDraft(book.id, payloadState, book.name);
      return;
    }
    if (isCloud()) {
      cloud()
        .saveBook(book.id, payloadState, book.version || 1, { keepalive: true })
        .catch(() => {});
      return;
    }
    fetch(`/api/books/${encodeURIComponent(book.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: payloadState }),
      keepalive: true,
    }).catch(() => {});
  }

  function handleSessionLost() {
    const lostBookId = state.activeBook?.id || requestedBookId() || readPendingBookId();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    clearTimeout(toastTimer);
    state.activeBook = null;
    state.books = [];
    state.user = null;
    state.deniedBookId = '';
    if (lostBookId) {
      setPendingBookId(lostBookId);
      syncLocationForBook(lostBookId);
    }
    if (isCloud() && cloud()?.forgetSession) cloud().forgetSession();
    resetSaveTracking();
    applyReadOnlyUi();
    switchAuthTab('login');
    showScreen('auth');
    setAuthError('Your session expired. Sign in again.');
  }

  /* ======================================================================
     SCREENS
     ====================================================================== */

  function showScreen(name) {
    state.screen = name;
    $('#screen-auth').hidden = name !== 'auth';
    $('#screen-books').hidden = name !== 'books';
    $('#screen-app').hidden = name !== 'app';
    const denied = $('#screen-denied');
    if (denied) denied.hidden = name !== 'denied';
    document.body.classList.toggle('in-app', name === 'app');
    if (name !== 'app') {
      document.body.classList.remove('is-resizing');
    }
    window.scrollTo(0, 0);
  }

  function setAuthError(message, info = false) {
    const el = $('#auth-error');
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      el.classList.remove('is-info');
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.classList.toggle('is-info', !!info);
  }

  function applyReadOnlyUi() {
    const ro = isReadOnly();
    document.body.classList.toggle('is-readonly', ro);
    document.body.classList.toggle('is-local-demo', isLocalDemo());
    if (ro && state.activeBook) {
      state.saveStatus = 'readonly';
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
    } else if (isLocalDemo() && state.activeBook) {
      state.saveStatus = 'local';
    } else if (!ro && state.saveStatus === 'readonly') {
      state.saveStatus = dataVersion > savedVersion ? 'dirty' : 'saved';
    }
    updateSaveChip();
  }

  function applyBackendUi() {
    const isC = isCloud();
    document.body.classList.toggle('is-cloud', isC);
    const cloudBox = $('#auth-cloud');
    if (cloudBox) cloudBox.hidden = !isC;
    const tabs = $('.auth-tabs');
    if (tabs) tabs.hidden = isC;
    const userLabel = $('#auth-user-label');
    if (userLabel) userLabel.textContent = isC ? 'ID' : 'USERNAME';
    const userInput = $('#auth-username');
    if (userInput) userInput.placeholder = isC ? 'Your issued ID' : 'e.g. sajid';
    const passInput = $('#auth-password');
    if (passInput) passInput.placeholder = isC ? 'Your password' : 'Minimum 4 characters';
    const demoBox = $('#auth-demo');
    if (demoBox) demoBox.hidden = !isC;
    const lede = $('#books-lede');
    if (lede) {
      lede.textContent = isC
        ? 'Sign in with your institution Google account or an ID issued by the owner. Books you own, that were shared with you by email, or that are public appear here. Every book has its own link; only owner-approved emails can open it.'
        : 'A book holds parallel projects as tabs. Every signed-in account on this machine can open the same books; edits and removals are stamped with the account ID.';
    }
  }

  function switchAuthTab(mode) {
    state.authMode = isCloud() ? 'login' : mode === 'register' ? 'register' : 'login';
    const isRegister = state.authMode === 'register';
    $$('.auth-tab').forEach((tab) => {
      const on = tab.dataset.authTab === state.authMode;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    $('#auth-confirm-field').hidden = !isRegister;
    $('#auth-confirm').required = isRegister;
    $('#auth-kicker').textContent = isRegister ? 'ACCESS / 02' : 'ACCESS / 01';
    $('#auth-title').textContent = isRegister ? 'Create your desk account.' : 'Sign in to your desk.';
    $('#auth-submit-label').textContent = isCloud() ? 'SIGN IN' : isRegister ? 'CREATE ACCOUNT' : 'ENTER TRACKER';
    $('#auth-password').autocomplete = isRegister ? 'new-password' : 'current-password';
    setAuthError('');
  }

  function resetAuthForm() {
    const form = $('#auth-form');
    form.reset();
    $('#auth-confirm-field').hidden = true;
    $('#auth-confirm').required = false;
    setAuthError('');
  }

  async function finishSignIn(user, { firstTime = false } = {}) {
    state.guestDemo = false;
    state.user = user;
    state.authBusy = false;
    state.deniedBookId = '';
    switchAuthTab('login');
    resetAuthForm();
    await loadBooksList();
    renderBooks();
    showScreen('books');
    startCloudPolling();
    if (firstTime) showToast(`Account created · ID ${fmtUserRef(user.id)}`);
    // A shared ?book=<id> link (kept in the URL or stashed across the Google redirect)
    // opens directly once the visitor is signed in. Access is checked by the backend.
    const targetId = requestedBookId() || readPendingBookId();
    setPendingBookId('');
    if (targetId) {
      syncLocationForBook(targetId);
      await openBook(targetId, { fromRoute: true });
    }
  }

  async function handleGoogleSignIn() {
    if (state.authBusy || !isCloud()) return;
    const btn = $('#auth-google');
    const label = $('#auth-google-label');
    state.authBusy = true;
    if (btn) btn.disabled = true;
    if (label) label.textContent = 'OPENING GOOGLE…';
    setAuthError('');
    const wantedBookId = requestedBookId();
    if (wantedBookId) setPendingBookId(wantedBookId);
    try {
      await cloud().signInWithGoogle();
    } catch (err) {
      state.authBusy = false;
      if (btn) btn.disabled = false;
      if (label) label.textContent = 'CONTINUE WITH GOOGLE';
      setAuthError(err.message || 'Could not open Google sign-in.');
    }
  }

  async function handleAuthSubmit() {
    if (state.authBusy) return;
    const username = $('#auth-username').value.trim();
    const password = $('#auth-password').value;
    const confirm = $('#auth-confirm').value;
    const mode = state.authMode;
    const cloudMode = isCloud();

    if (!/^[A-Za-z0-9_.-]{3,24}$/.test(username)) {
      setAuthError(cloudMode ? 'Enter the ID issued to you (3–24 letters, numbers, dot, dash or underscore).' : 'Username must be 3–24 characters using letters, numbers, dot, dash or underscore.');
      $('#auth-username').focus();
      return;
    }
    if (!cloudMode && password.length < 4) {
      setAuthError('Password must be at least 4 characters.');
      $('#auth-password').focus();
      return;
    }
    if (cloudMode && !password) {
      setAuthError('Enter your password.');
      $('#auth-password').focus();
      return;
    }
    if (!cloudMode && mode === 'register' && password !== confirm) {
      setAuthError('Passwords do not match.');
      $('#auth-confirm').focus();
      return;
    }

    state.authBusy = true;
    const btn = $('#auth-submit');
    const label = $('#auth-submit-label');
    btn.disabled = true;
    label.textContent = cloudMode ? 'SIGNING IN…' : mode === 'register' ? 'CREATING ACCOUNT…' : 'CHECKING…';
    setAuthError('');

    try {
      const data = cloudMode
        ? { user: await cloud().signInWithPassword(username, password) }
        : await api(mode === 'register' ? '/api/register' : '/api/login', {
            method: 'POST',
            body: { username, password },
          });
      await finishSignIn(data.user, { firstTime: !cloudMode && mode === 'register' });
    } catch (err) {
      setAuthError(err.message || 'Could not sign in.');
    } finally {
      state.authBusy = false;
      btn.disabled = false;
      label.textContent = cloudMode ? 'SIGN IN' : state.authMode === 'register' ? 'CREATE ACCOUNT' : 'ENTER TRACKER';
    }
  }

  async function loadBooksList() {
    if (isCloud()) {
      state.books = await cloud().listBooks(state.user);
      return;
    }
    const data = await api('/api/books');
    state.books = Array.isArray(data.books) ? data.books : [];
  }

  function renderBooks() {
    if (!state.user) return;
    $('#books-account-id').textContent = isCloud() ? (state.user.role === 'admin' ? 'ADMIN' : 'MEMBER') : `ID · ${state.user.id}`;
    $('#books-account-name').textContent = state.user.username;
    const adminBtn = $('#books-admin-btn');
    if (adminBtn) adminBtn.hidden = !(isCloud() && state.user.role === 'admin');
    const grid = $('#books-grid');
    const books = state.books;
    if (!books.length) {
      grid.innerHTML = `<div class="books-empty">
        <h3>NO BOOKS YET.</h3>
        <p>Create your first book to start a shared scheduling desk. A book opens with Project 1 already seeded with three task columns and six empty rows.</p>
        <button type="button" class="btn btn-solid" data-action="new-book"><span aria-hidden="true">+</span> CREATE FIRST BOOK</button>
      </div>`;
      return;
    }
    grid.innerHTML = books.map((b, i) => bookCardHTML(b, i)).join('');
  }

  function bookCardHTML(book, index) {
    const rawColors = Array.isArray(book.colors) ? book.colors : [];
    const colors = rawColors
      .slice(0, 6)
      .map((hex) => `<i style="background:${rgba(safeHex(hex, '#7C8087', true), 0.66)}"></i>`)
      .join('');
    const projectsLabel = `${book.projectCount} PROJECT${book.projectCount === 1 ? '' : 'S'}`;
    const worksLabel = `${book.workCount} TASK${book.workCount === 1 ? '' : 'S'}`;
    const cloudMode = isCloud();
    const role = cloudMode ? book.role || 'viewer' : 'owner';
    const editor = book.updatedBy
      ? ` · BY ${String(book.updatedByUsername || 'unknown').toUpperCase()}${cloudMode ? '' : ` ${book.updatedBy}`}`
      : '';
    const ownerLabel = book.ownerEmail || book.ownerUsername || '';
    const ownerLine = cloudMode && role !== 'owner' && ownerLabel ? ` · OWNER ${String(ownerLabel).toUpperCase()}` : '';
    const publicViewer = cloudMode && book.isPublic === true && role !== 'owner';
    const roleBadge = cloudMode
      ? `<span class="book-role is-${escAttr(publicViewer ? 'public' : role)}">${esc(publicViewer ? 'PUBLIC' : role.toUpperCase())}</span>`
      : '';
    const shareBtn = cloudMode && role === 'owner'
      ? `<button type="button" class="book-share" data-action="share-book" data-book-id="${escAttr(book.id)}" aria-label="Share book ${escAttr(book.name)}" title="Manage who can open this book">SHARE</button>`
      : '';
    const deleteBtn = role === 'owner'
      ? `<button type="button" class="book-delete" data-action="delete-book-prompt" data-book-id="${escAttr(book.id)}" aria-label="Delete book ${escAttr(book.name)}" title="Delete book">×</button>`
      : '';
    const linkBtn = `<button type="button" class="book-share book-link" data-action="copy-book-link" data-book-id="${escAttr(book.id)}" aria-label="Copy link to book ${escAttr(book.name)}" title="Copy book link">LINK</button>`;
    const peopleLine = cloudMode && (book.memberCount || 0) > 0 ? ` · ${book.memberCount} COLLABORATOR${book.memberCount === 1 ? '' : 'S'}` : '';
    return `<article class="book-card ${cloudMode ? 'is-cloud-card' : ''}" role="button" tabindex="0" data-book-id="${escAttr(book.id)}" aria-label="Open book ${escAttr(book.name)}">
      <div class="book-card-top">
        <span class="book-card-id">BOOK / ${String(index + 1).padStart(2, '0')} · ${esc(String(book.id).slice(-6).toUpperCase())}</span>
        <span class="book-card-tools">${roleBadge}${linkBtn}${shareBtn}${deleteBtn}</span>
      </div>
      <div class="book-colors">${colors || '<i class="is-empty"></i>'}</div>
      <h2>${esc(book.name)}</h2>
      <div class="book-meta">${projectsLabel} · ${worksLabel}${esc(ownerLine)}${esc(peopleLine)}<br>EDITED ${esc(fmtDateTime(book.updatedAt).toUpperCase())}${esc(editor)}</div>
      <div class="book-foot">
        <span>OPEN BOOK</span>
        <span class="book-open">${book.projectCount} TAB${book.projectCount === 1 ? '' : 'S'} <span aria-hidden="true">→</span></span>
      </div>
    </article>`;
  }

  function showAccessDenied(bookId) {
    const id = String(bookId || '');
    state.deniedBookId = id;
    state.activeBook = null;
    resetSaveTracking();
    applyReadOnlyUi();
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    hideTooltip();
    syncLocationForBook(id);
    const user = state.user;
    const isC = isCloud();
    const who = isC
      ? (user?.email ? `${user.username} (${user.email})` : user?.username || '')
      : user?.username || '';
    const idEl = $('#denied-account-id');
    if (idEl) idEl.textContent = isC ? (user?.role === 'admin' ? 'ADMIN' : 'MEMBER') : `ID · ${user?.id || '—'}`;
    const nameEl = $('#denied-account-name');
    if (nameEl) nameEl.textContent = user?.username || '—';
    const linkEl = $('#denied-book-link');
    if (linkEl) linkEl.textContent = id ? canonicalBookUrl(id) : '';
    const copyEl = $('#denied-copy');
    if (copyEl) {
      copyEl.textContent = isC
        ? `Only the book owner and the emails they have given access to can open this book. You are signed in as ${who || 'this account'}. Ask the owner to share the book with that email, or sign in with another account.`
        : 'This book link could not be opened with your account. It may have been deleted, or this account does not have access.';
    }
    showScreen('denied');
  }

  async function leaveDeniedToBooks() {
    state.deniedBookId = '';
    syncLocationForBook('');
    showScreen('books');
    try {
      await loadBooksList();
      renderBooks();
    } catch (err) {
      if (err.status === 401) handleSessionLost();
      else showToast(err.message || 'Could not load books.');
    }
  }

  async function openBook(bookId, { fromRoute = false } = {}) {
    const seq = ++openBookSeq;
    const card = document.querySelector(`.book-card[data-book-id="${cssEscape(bookId)}"]`);
    if (card) card.classList.add('is-loading');
    try {
      const data = isCloud() ? await cloud().getBook(bookId, state.user) : await api(`/api/books/${encodeURIComponent(bookId)}`);
      if (seq !== openBookSeq) return false;
      // Public books opened by a non-owner are an editable, browser-local demo sandbox:
      // use any saved local draft instead of the server copy and never save back.
      const localDemo = isCloud() && data.isPublic === true && (data.role || 'viewer') === 'viewer';
      const draft = localDemo ? readDemoDraft(data.id) : null;
      const normalized = normalizeBookState(draft ? draft.state : data.state, state.user);
      clearUndoForBook(data.id);
      state.activeBook = {
        id: data.id,
        name: (draft && draft.name) || data.name,
        state: normalized,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        updatedByUsername: data.updatedByUsername || '',
        role: isCloud() ? data.role || 'viewer' : 'owner',
        version: isCloud() ? data.version || 1 : 0,
        isPublic: isCloud() && data.isPublic === true,
        localDemo,
        ownerUsername: data.ownerUsername || '',
        ownerEmail: data.ownerEmail || '',
      };
      state.guestDemo = false;
      state.deniedBookId = '';
      setPendingBookId('');
      initUiForBook(data.id);
      resetSaveTracking();
      applyReadOnlyUi();
      closePopover({ runCancel: false });
      closeModal();
      closeMobileSheets();
      hideTooltip();
      showScreen('app');
      syncLocationForBook(data.id);
      applySplit(state.ui.splitFrac);
      renderTabs();
      renderEditor({ resetScroll: true });
      renderGantt({ preserveScroll: false });
      updateSaveChip();
      if (draft) showToast('Your locally saved demo changes were restored.');
      return true;
    } catch (err) {
      if (seq !== openBookSeq) return false;
      if (card) card.classList.remove('is-loading');
      if (err.status === 401) {
        handleSessionLost();
        return false;
      }
      if (fromRoute && (err.status === 403 || err.status === 404 || err.code === 'not_found')) {
        showAccessDenied(bookId);
        return false;
      }
      showToast(err.message || 'Could not open that book.');
      return false;
    }
  }

  function applyGuestDemo(data) {
    if (!data || !data.id || !data.state) return false;
    const guestActor = { id: 'local-guest', username: 'guest', email: '', role: 'member', guest: true };
    const draft = readDemoDraft(data.id);
    const normalized = normalizeBookState(draft ? draft.state : data.state, guestActor);
    clearUndoForBook(data.id);
    state.guestDemo = true;
    state.deniedBookId = '';
    state.user = guestActor;
    state.books = [];
    state.activeBook = {
      id: data.id,
      name: (draft && draft.name) || data.name,
      state: normalized,
      createdAt: data.created_at || '',
      updatedAt: data.updated_at || '',
      updatedByUsername: data.owner?.username || 'owner',
      role: 'viewer',
      version: Number(data.version) || 1,
      isPublic: true,
      localDemo: true,
      ownerUsername: data.owner?.username || '',
      ownerEmail: data.owner?.email || '',
    };
    setPendingBookId('');
    initUiForBook(data.id);
    resetSaveTracking();
    applyReadOnlyUi();
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    hideTooltip();
    switchAuthTab('login');
    resetAuthForm();
    showScreen('app');
    syncLocationForBook(data.id);
    applySplit(state.ui.splitFrac);
    renderTabs();
    renderEditor({ resetScroll: true });
    renderGantt({ preserveScroll: false });
    updateSaveChip();
    if (draft) showToast('Your locally saved demo changes were restored.');
    return true;
  }

  async function openPublicDemo() {
    if (!isCloud() || !cloud()?.getPublicDemo || state.authBusy) return;
    state.authBusy = true;
    setAuthError('');
    const demoBtn = $('#auth-demo-btn');
    const oldHTML = demoBtn ? demoBtn.innerHTML : '';
    if (demoBtn) {
      demoBtn.disabled = true;
      demoBtn.textContent = 'LOADING PUBLIC DEMO…';
    }
    try {
      const data = await cloud().getPublicDemo();
      if (!data || !data.id || !data.state) {
        setAuthError('The public demo book is not available yet.');
        return;
      }
      applyGuestDemo(data);
    } catch (err) {
      setAuthError(err.message || 'Could not open the public demo.');
    } finally {
      state.authBusy = false;
      const btn = $('#auth-demo-btn');
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = oldHTML;
      }
    }
  }

  function exitGuestDemo() {
    if (!state.guestDemo) return;
    state.guestDemo = false;
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    hideTooltip();
    state.activeBook = null;
    state.user = null;
    state.books = [];
    state.deniedBookId = '';
    setPendingBookId('');
    syncLocationForBook('');
    resetSaveTracking();
    applyReadOnlyUi();
    applyBackendUi();
    switchAuthTab('login');
    resetAuthForm();
    showScreen('auth');
    setAuthError('');
  }

  async function goBooks() {
    if (state.guestDemo) {
      exitGuestDemo();
      return;
    }
    if (!state.activeBook) {
      syncLocationForBook('');
      showScreen('books');
      return;
    }
    await saveAllNow();
    if (!state.activeBook) return; // session was lost and the sign-in screen is already showing
    if (state.saveStatus === 'error' && !saveErrorFatal) {
      showToast(
        isCloud()
          ? 'Could not save your changes. Check your connection, then try again.'
          : 'Could not save your changes. Check the local server, then try again.'
      );
      return;
    }
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    hideTooltip();
    state.activeBook = null;
    state.deniedBookId = '';
    resetSaveTracking();
    applyReadOnlyUi();
    syncLocationForBook('');
    try {
      await loadBooksList();
      renderBooks();
      showScreen('books');
    } catch (err) {
      if (err.status === 401) handleSessionLost();
      else showToast(err.message || 'Could not load books.');
    }
  }

  async function doLogout({ keepBook = false } = {}) {
    await saveAllNow();
    if (!state.user) return; // session was already lost
    if (state.activeBook && state.saveStatus === 'error' && !saveErrorFatal) {
      showToast(
        isCloud()
          ? 'Could not save your changes. Check your connection, then try again.'
          : 'Could not save your changes. Check the local server, then try again.'
      );
      return;
    }
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      if (isCloud()) await cloud().signOut();
      else await api('/api/logout', { method: 'POST' });
    } catch {
      /* Logging out locally still clears the screen. */
    }
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    hideTooltip();
    state.activeBook = null;
    state.user = null;
    state.books = [];
    state.deniedBookId = '';
    if (!keepBook) {
      setPendingBookId('');
      syncLocationForBook('');
    }
    resetSaveTracking();
    applyReadOnlyUi();
    applyBackendUi();
    switchAuthTab('login');
    resetAuthForm();
    showScreen('auth');
    if (keepBook && requestedBookId()) {
      setAuthError('Sign in with an email that has access to open this book.', true);
    }
  }

  /* ======================================================================
     TOAST + TOOLTIP
     ====================================================================== */

  function showToast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      toastTimer = null;
    }, 2800);
  }

  function hideTooltip() {
    const el = $('#tooltip');
    if (!el) return;
    el.hidden = true;
    el.classList.remove('is-pinned');
    tipState.target = null;
    tipState.pinned = false;
  }

  function positionTooltip(target) {
    const el = $('#tooltip');
    if (!target || !target.isConnected) {
      hideTooltip();
      return;
    }
    const r = target.getBoundingClientRect();
    const tw = el.offsetWidth;
    const th = el.offsetHeight;
    const margin = 8;
    let left = r.left;
    let top = r.bottom + 7;
    if (left + tw > window.innerWidth - margin) left = window.innerWidth - margin - tw;
    if (left < margin) left = margin;
    if (top + th > window.innerHeight - margin) top = r.top - th - 7;
    if (top < margin) top = margin;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function showTooltipFor(target, pinned = false) {
    const text = target?.dataset?.tip;
    const resizing = document.body.classList.contains('is-resizing-col') || document.body.classList.contains('is-resizing-row');
    if (!text || resizing || (!pinned && (isMobileUi() || popover || $('#modal-root')?.hidden === false))) {
      hideTooltip();
      return;
    }
    const el = $('#tooltip');
    tipState.target = target;
    tipState.pinned = pinned;
    el.textContent = text;
    el.hidden = false;
    el.classList.toggle('is-pinned', pinned);
    positionTooltip(target);
  }

  function toggleInfoTooltip(target) {
    if (!target || !target.dataset || !target.dataset.tip) return;
    if (tipState.pinned && tipState.target === target) hideTooltip();
    else showTooltipFor(target, true);
  }

  /* ======================================================================
     POPOVER MANAGER
     ====================================================================== */

  const popoverRoot = () => $('#popover-root');

  function clampPopoverPosition(el, left, top) {
    const margin = 4;
    const maxLeft = Math.max(margin, window.innerWidth - el.offsetWidth - margin);
    // Keep the panel horizontally on screen, but let it be dragged down past the bottom
    // edge so only its header/context bar stays visible (freeing room in the editor).
    const minVisibleH = Math.min(el.offsetHeight, 40);
    const maxTop = Math.max(margin, window.innerHeight - minVisibleH - margin);
    return { left: clamp(left, margin, maxLeft), top: clamp(top, margin, maxTop) };
  }

  function onPopoverDragMove(e) {
    if (!popoverDrag) return;
    const el = popoverDrag.el;
    if (!el || !el.isConnected) {
      endPopoverDrag();
      return;
    }
    const pos = clampPopoverPosition(el, e.clientX - popoverDrag.offsetX, e.clientY - popoverDrag.offsetY);
    popoverDrag.left = pos.left;
    popoverDrag.top = pos.top;
    if (popoverDrag.popover) popoverDrag.popover.dragPos = { left: pos.left, top: pos.top };
    el.style.left = `${Math.round(pos.left)}px`;
    el.style.top = `${Math.round(pos.top)}px`;
  }

  function endPopoverDrag() {
    if (!popoverDrag) return;
    const drag = popoverDrag;
    popoverDrag = null;
    drag.el?.classList.remove('is-dragging');
    document.body.classList.remove('is-dragging-popover');
    window.removeEventListener('pointermove', onPopoverDragMove);
    window.removeEventListener('pointerup', endPopoverDrag);
    window.removeEventListener('pointercancel', endPopoverDrag);
    window.removeEventListener('blur', endPopoverDrag);
  }

  function startPopoverDrag(e, el, pop) {
    if (!el || !pop) return;
    const r = el.getBoundingClientRect();
    popoverDrag = {
      el,
      popover: pop,
      offsetX: e.clientX - r.left,
      offsetY: e.clientY - r.top,
      left: r.left,
      top: r.top,
    };
    pop.dragPos = { left: r.left, top: r.top };
    el.classList.add('is-dragging');
    document.body.classList.add('is-dragging-popover');
    window.addEventListener('pointermove', onPopoverDragMove);
    window.addEventListener('pointerup', endPopoverDrag);
    window.addEventListener('pointercancel', endPopoverDrag);
    window.addEventListener('blur', endPopoverDrag);
  }

  function closePopover({ runCancel = true } = {}) {
    if (!popover) return;
    endPopoverDrag();
    const old = popover;
    popover = null;
    const root = popoverRoot();
    if (root) root.innerHTML = '';
    if (runCancel && typeof old.onCancel === 'function') {
      try {
        old.onCancel();
      } catch (err) {
        console.warn('[SPT] popover cancel failed', err);
      }
    }
  }

  function positionPopover() {
    if (!popover) return;
    const el = popoverRoot().firstElementChild;
    if (!el) return;
    if (window.matchMedia('(max-width: 760px)').matches) {
      el.style.left = '';
      el.style.top = '';
      return;
    }
    if (popover.dragPos) {
      const pos = clampPopoverPosition(el, popover.dragPos.left, popover.dragPos.top);
      popover.dragPos = { left: pos.left, top: pos.top };
      el.style.left = `${Math.round(pos.left)}px`;
      el.style.top = `${Math.round(pos.top)}px`;
      return;
    }
    const anchor = popover.anchorEl;
    const margin = 8;
    let r = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null;
    if (!r || (r.width === 0 && r.height === 0)) {
      r = popover.anchorRect || { left: window.innerWidth / 2 - 100, right: window.innerWidth / 2 + 100, top: 120, bottom: 120, width: 200, height: 0 };
    }
    const pw = el.offsetWidth;
    const ph = el.offsetHeight;
    let left = r.left;
    let top = r.bottom + 6;
    if (popover.align === 'right') left = r.right - pw;
    else if (popover.align === 'center') left = r.left + r.width / 2 - pw / 2;
    if (popover.placement === 'top') top = r.top - ph - 6;
    if (popover.placement !== 'top' && top + ph > window.innerHeight - margin && r.top - ph - 6 >= margin) {
      top = r.top - ph - 6;
    }
    if (top + ph > window.innerHeight - margin) top = window.innerHeight - margin - ph;
    if (top < margin) top = margin;
    if (left + pw > window.innerWidth - margin) left = window.innerWidth - margin - pw;
    if (left < margin) left = margin;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function renderPopover() {
    if (!popover) return;
    hideTooltip();
    const root = popoverRoot();
    const html = popover.render();
    root.innerHTML = `<div class="popover ${popover.className || ''}" role="dialog" tabindex="-1">${html}</div>`;
    const el = root.firstElementChild;
    if (!el) return;
    if (popover.scrollTop != null) {
      el.scrollTop = popover.scrollTop;
      popover.scrollTop = null;
    }
    positionPopover();
  }

  function openPopover(next, anchorEl) {
    if (popover) closePopover();
    hideTooltip();
    popover = next;
    popover.openedAt = performance.now();
    if (anchorEl) popover.anchorEl = anchorEl;
    if (!popover.anchorEl && anchorEl) popover.anchorEl = anchorEl;
    renderPopover();
  }

  function rerenderPopoverPreservingScroll() {
    if (!popover) return;
    const el = popoverRoot().firstElementChild;
    if (el) popover.scrollTop = el.scrollTop;
    renderPopover();
  }

  function refreshAnchoredPopover() {
    if (!popover) return;
    positionPopover();
  }

  /* ---- Tab / column item menu (color + history + delete) ---- */

  function itemMenuData(kind, targetId, colId) {
    if (kind === 'tab') {
      const p = getProject(targetId);
      return p ? { obj: p, hex: p.color, label: p.name, history: p.history || [], project: p } : null;
    }
    const p = getProject(targetId) || activeProject();
    const col = getColumn(p, colId);
    return col ? { obj: col, hex: col.color, label: col.name, history: col.history || [], project: p } : null;
  }

  function historyActionMeta(action) {
    if (action === 'created') return { label: 'CREATED', sign: '+' };
    if (action === 'renamed') return { label: 'RENAMED', sign: '~' };
    if (action === 'recolored') return { label: 'RECOLORED', sign: '●' };
    return { label: 'UPDATED', sign: '·' };
  }

  function itemHistoryHTML(history, historyOpen) {
    const list = [...history].reverse();
    if (!list.length) return `<div class="menu-empty">No history recorded yet.</div>`;
    if (!historyOpen) {
      return `<button type="button" class="btn-mini history-toggle-btn" data-action="item-history-toggle" aria-expanded="false">SHOW ${list.length} HISTORY ENTRIES ▾</button>`;
    }
    const items = list.map((h) => {
      const meta = historyActionMeta(h.action);
      return `<div class="history-item is-added">
        <div class="history-action"><span class="h-sign">${meta.sign}</span><span>${meta.label}</span></div>
        <div class="history-label">${esc(h.detail || 'Updated.')}</div>
        <div class="history-meta">${esc(fmtDateTime(h.at))}<br>BY ${esc(h.byUsername || 'unknown')} · ID ${esc(fmtUserRef(h.by || 'unknown'))}</div>
      </div>`;
    }).join('');
    const hideRow = `<div class="history-hide-row"><button type="button" class="btn-mini" data-action="item-history-toggle" aria-expanded="true">HIDE HISTORY ▴</button></div>`;
    return `<div class="history-list">${items}</div>${hideRow}`;
  }

  function itemMenuHTML(pop) {
    const data = itemMenuData(pop.kind, pop.targetId, pop.colId);
    if (!data) return '';
    const currentHex = data.hex || '';
    const kindLabel = pop.kind === 'tab' ? 'TAB MENU' : 'TASK COLUMN MENU';
    const swatches = PALETTE.map((c) => {
      const selected = normalizeHex(c.hex) === normalizeHex(currentHex);
      return `<button type="button" class="palette-swatch ${selected ? 'is-selected' : ''}" data-action="pick-color" data-kind="${pop.kind}" data-target-id="${escAttr(pop.targetId)}" data-col-id="${escAttr(pop.colId || '')}" data-hex="${escAttr(c.hex)}" style="--sw:${rgba(c.hex, 0.78)}" aria-label="${escAttr(c.name)}" aria-pressed="${selected}" title="${escAttr(c.name)} ${c.hex}"></button>`;
    }).join('');
    const history = data.history || [];
    let deleteBtn = '';
    if (pop.kind === 'column') {
      if (data.project && data.project.columns.length > 1) {
        deleteBtn = `<button type="button" class="menu-danger" data-action="col-delete" data-col-id="${escAttr(pop.colId)}">× DELETE COLUMN</button>`;
      }
    } else {
      deleteBtn = `<button type="button" class="menu-danger" data-action="tab-close" data-project-id="${escAttr(pop.targetId)}">× REMOVE PROJECT</button>`;
    }
    return `<div class="popover-head"><span class="popover-head-title">${dotsIconSvg()} ${kindLabel}</span><button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button></div>
      <div class="popover-body item-menu-body">
        <div class="item-menu-kicker">${pop.kind === 'tab' ? 'PROJECT' : 'TASK COLUMN'} / ${esc(truncate(data.label, 38))}</div>
        <div class="item-menu-head"><span>COLOR</span><span class="item-menu-current">${esc(colorName(currentHex).toUpperCase())} · ${esc(normalizeHex(currentHex))}</span></div>
        <div class="palette-grid">${swatches}</div>
        <div class="item-menu-section">
          <div class="item-menu-head"><span>HISTORY</span><span class="pred-count">${history.length}</span></div>
          ${itemHistoryHTML(history, pop.historyOpen)}
        </div>
        ${deleteBtn}
      </div>`;
  }

  function toggleItemMenu(kind, targetId, colId, anchorEl) {
    const key = `item:${kind}:${colId || targetId}`;
    if (popover && popover.type === 'itemmenu' && popover.key === key) {
      closePopover();
      return;
    }
    if (!itemMenuData(kind, targetId, colId)) return;
    const pop = {
      type: 'itemmenu',
      key,
      kind,
      targetId,
      colId,
      className: 'popover-itemmenu',
      anchorEl,
      historyOpen: false,
      render: () => itemMenuHTML(pop),
    };
    openPopover(pop, anchorEl);
  }

  function pickColor(kind, targetId, colId, hex) {
    if (!ensureCanEdit()) return;
    const chosen = PALETTE.find((c) => c.hex.toLowerCase() === String(hex).toLowerCase());
    if (!chosen) return;
    const data = itemMenuData(kind, targetId, colId);
    if (!data) return;
    const obj = data.obj;
    const oldName = colorName(obj.color);
    if (normalizeHex(obj.color) === normalizeHex(chosen.hex)) {
      closePopover({ runCancel: false });
      return;
    }
    const before = cloneBookState();
    obj.color = chosen.hex;
    touchAudit(obj);
    pushHistory(obj, 'recolored', `Color changed from ${oldName} to ${chosen.name}.`);
    pushUndo('color change', before);
    closePopover({ runCancel: false });
    hideTooltip();
    markDirty();
    renderTabs();
    renderEditor();
    renderGantt({ preserveScroll: true });
  }

  /* ---- Date picker popover ---- */

  function datePickerHTML(pop) {
    const y = pop.viewY;
    const m = pop.viewM;
    const firstMs = Date.UTC(y, m - 1, 1);
    const firstDow = new Date(firstMs).getUTCDay();
    const offset = (firstDow + 6) % 7;
    const gridStart = firstMs - offset * DAY_MS;
    const today = todayLocal();
    const monthKey = `${y}-${pad2(m)}`;
    // The grid is Monday-first (offset above), so the weekday header is Monday-first too.
    let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span class="dp-dow">${d}</span>`).join('');
    for (let i = 0; i < 42; i += 1) {
      const ds = msToDate(gridStart + i * DAY_MS);
      const isOther = ds.slice(0, 7) !== monthKey;
      const isSelected = pop.selected === ds;
      const isToday = ds === today;
      cells += `<button type="button" class="dp-day ${isOther ? 'is-other' : ''} ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}" data-action="dp-pick" data-date="${ds}" aria-label="${escAttr(fmtDateShort(ds))}" aria-pressed="${isSelected}">${Number(ds.slice(8, 10))}</button>`;
    }
    return `<div class="popover-head"><span class="popover-head-title">${pop.endColId ? 'PICK END DATE' : 'PICK A DATE'}</span><button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button></div>
      <div class="popover-body">
        <div class="dp-nav">
          <button type="button" class="dp-nav-btn" data-action="dp-prev" aria-label="Previous month">←</button>
          <span class="dp-month">${MONTHS_LONG[m - 1]} ${y}</span>
          <button type="button" class="dp-nav-btn" data-action="dp-next" aria-label="Next month">→</button>
        </div>
        <div class="dp-grid">${cells}</div>
        <div class="dp-foot">
          <button type="button" class="btn-mini" data-action="dp-today">TODAY</button>
          <button type="button" class="btn-mini" data-action="dp-clear">CLEAR</button>
          <button type="button" class="btn-mini" data-action="popover-close">CANCEL</button>
        </div>
      </div>`;
  }

  function toggleDatePicker(rowId, anchorEl, { endColId = '' } = {}) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    const row = getRow(p, rowId);
    if (!row) return;
    let base = isValidDate(row.date) ? row.date : todayLocal();
    let selected = isValidDate(row.date) ? row.date : null;
    if (endColId) {
      if (!isValidDate(row.date)) {
        showToast('Pick a start date first.');
        return;
      }
      const cell = row.cells?.[endColId];
      if (!cell || !cell.value?.trim()) {
        showToast('Type a task name first.');
        return;
      }
      const end = eventEndDate(row.date, cell);
      base = end || row.date;
      selected = end || row.date;
    }
    const key = endColId ? `edp:${rowId}:${endColId}` : `dp:${rowId}`;
    if (popover && popover.type === 'datepicker' && popover.key === key) {
      closePopover();
      return;
    }
    const pop = {
      type: 'datepicker',
      key,
      rowId,
      endColId,
      viewY: Number(base.slice(0, 4)),
      viewM: Number(base.slice(5, 7)),
      selected,
      anchorEl,
      className: 'popover-datepicker',
      render: () => datePickerHTML(pop),
    };
    openPopover(pop, anchorEl);
  }

  function requestEndDateChange(rowId, colId, newEndRaw) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    const row = getRow(p, rowId);
    const col = getColumn(p, colId);
    if (!p || !row || !col) return;
    if (popover) closePopover({ runCancel: false });
    if (!isValidDate(row.date)) {
      showToast('Pick a start date first.');
      updateWorkCellAuditDom(rowId, colId, row.cells?.[colId]);
      return;
    }
    const cell = row.cells?.[colId];
    if (!cell || !cell.value?.trim()) {
      showToast('Type a task name first.');
      return;
    }
    let newEnd = typeof newEndRaw === 'string' ? newEndRaw.trim() : '';
    if (newEnd && !isValidDate(newEnd)) return;
    if (newEnd && newEnd < row.date) {
      showToast('End date cannot be before the start date.');
      return;
    }
    if (newEnd === row.date) newEnd = '';
    if (newEnd && diffDays(row.date, newEnd) + 1 > MAX_EVENT_DAYS) {
      showToast('That end date is too far in the future.');
      return;
    }
    const oldEnd = eventEndDate(row.date, cell);
    if (newEnd === oldEnd) return;
    const before = cloneBookState();
    const at = nowIso();
    const u = state.user;
    ensureCreated(cell, u, at);
    cell.endDate = newEnd;
    const spanDays = newEnd ? diffDays(row.date, newEnd) + 1 : 1;
    pushHistory(
      cell,
      'ends',
      newEnd
        ? `End date set to ${fmtDateShort(newEnd)} (${spanDays}-day event).`
        : 'End date cleared; event ends on its start date.',
      u,
      at
    );
    touchAudit(cell, u, at);
    updateWorkCellAuditDom(rowId, colId, cell);
    pushUndo('end date change', before);
    renderEditor();
    renderGantt({ preserveScroll: true });
    markDirty();
  }

  /* ---- Date change + reschedule chain ---- */

  function workLabelForKey(project, key, fallbackLabel = null) {
    if (!project) return fallbackLabel || 'Removed event';
    const { rowId, colId } = parseWorkKey(key);
    const ri = project.rows.findIndex((r) => r.id === rowId);
    const row = ri >= 0 ? project.rows[ri] : null;
    const col = getColumn(project, colId);
    if (!row || !col) return fallbackLabel || 'Removed event';
    const val = cellValue(row, col.id).trim();
    const end = eventEndDate(row.date, row.cells?.[col.id]);
    const datePart = isValidDate(row.date) ? `${fmtDateShort(row.date)}${end ? ` → ${fmtDateShort(end)}` : ''} · ` : '';
    return `${col.name} · Row ${ri + 1} · ${datePart}${val ? `“${truncate(val, 44)}”` : '(empty task)'}`;
  }

  function computeChainRowIds(project, startRowId) {
    const visited = new Set([startRowId]);
    const queue = [startRowId];
    while (queue.length) {
      const rid = queue.shift();
      const row = getRow(project, rid);
      if (!row) continue;
      for (const col of project.columns) {
        if (!hasWork(row, col.id)) continue;
        const srcKey = workKey(rid, col.id);
        for (const r2 of project.rows) {
          if (visited.has(r2.id)) continue;
          let linked = false;
          for (const c2 of project.columns) {
            const cell2 = r2.cells?.[c2.id];
            if (!cell2 || !cell2.value?.trim() || !Array.isArray(cell2.predecessors)) continue;
            if (cell2.predecessors.some((pr) => pr.key === srcKey)) {
              linked = true;
              break;
            }
          }
          if (linked) {
            visited.add(r2.id);
            queue.push(r2.id);
          }
        }
      }
    }
    return visited;
  }

  function getLaterRows(project, rowId, oldDate) {
    return project.rows.filter((r) => r.id !== rowId && rowHasWorks(project, r) && isValidDate(r.date) && r.date > oldDate);
  }

  function updateDateDisplayInDom(dateCell, date) {
    if (!dateCell) return;
    const valid = isValidDate(date);
    const trigger = dateCell.querySelector('[data-date-trigger]');
    if (!trigger) return;
    const valueEl = trigger.querySelector('.date-value');
    const dowEl = trigger.querySelector('.date-dow');
    if (valueEl) valueEl.textContent = valid ? fmtDateShort(date) : 'Pick date';
    else trigger.textContent = valid ? fmtDateShort(date) : 'Pick date';
    if (dowEl) dowEl.textContent = valid ? weekdayShort(date) : '·';
    trigger.classList.toggle('is-empty', !valid);
  }

  function previewDateInDom(rowId, date) {
    const dateCell = document.querySelector(`.date-cell[data-row-id="${cssEscape(rowId)}"]`);
    if (!dateCell) return;
    updateDateDisplayInDom(dateCell, date);
  }

  function updateDateDomFromState(rowId) {
    const p = activeProject();
    const row = getRow(p, rowId);
    const dateCell = document.querySelector(`.date-cell[data-row-id="${cssEscape(rowId)}"]`);
    if (!row || !dateCell) return;
    updateDateDisplayInDom(dateCell, isValidDate(row.date) ? row.date : '');
  }

  function rescheduleHTML(pop) {
    const project = getProject(pop.projectId);
    const projectName = project ? project.name : 'this project';
    const direct = pop.directWorks;
    const subject = direct > 1 ? `this row (${direct} tasks)` : 'this task';
    const chainDesc = pop.chainRowCount === 0
      ? `No linked successors; only ${subject} moves by ${daysLabel(pop.delta)}.`
      : `Moves ${subject} and ${pop.chainWorkCount} task${pop.chainWorkCount === 1 ? '' : 's'} in ${pop.chainRowCount} downstream row${pop.chainRowCount === 1 ? '' : 's'} by ${daysLabel(pop.delta)}.`;
    const laterDesc = pop.laterRowCount === 0
      ? `No tasks sit on later dates in “${projectName}”; this behaves like the first option.`
      : `Moves ${subject} and ${pop.laterWorkCount} task${pop.laterWorkCount === 1 ? '' : 's'} on later dates in “${projectName}” by ${daysLabel(pop.delta)}. Only this project is touched.`;
    return `<div class="popover-head"><span class="popover-head-title">RESCHEDULE · ${esc(daysLabel(pop.delta))}</span><button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button></div>
      <div class="popover-body">
        <div class="rs-date">
          <span class="rs-date-tag">${esc(fmtDateShort(pop.oldDate))}</span>
          <span class="rs-date-arrow" aria-hidden="true">→</span>
          <span class="rs-date-tag">${esc(fmtDateShort(pop.newDate))}</span>
          <span class="rs-delta">${esc(daysLabel(pop.delta))}</span>
        </div>
        <button type="button" class="rs-choice" data-action="reschedule-apply" data-scope="chain">
          <div class="rs-choice-top"><span class="rs-title">THIS TASK + SUCCESSORS</span><span class="rs-tag">CHAIN · DEFAULT</span></div>
          <span class="rs-desc">${esc(chainDesc)}</span>
        </button>
        <button type="button" class="rs-choice" data-action="reschedule-apply" data-scope="later">
          <div class="rs-choice-top"><span class="rs-title">THIS TASK + LATER TASKS</span><span class="rs-tag">LATER DATES</span></div>
          <span class="rs-desc">${esc(laterDesc)}</span>
        </button>
        <p class="rs-note">Only “${esc(projectName)}” changes. Other project tabs are never shifted.</p>
        <div class="rs-cancel-row"><button type="button" class="btn-mini" data-action="reschedule-cancel">CANCEL</button></div>
      </div>`;
  }

  function requestDateChange(rowId, newDateRaw, anchorEl) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    const row = getRow(p, rowId);
    if (!row) return;
    const oldDate = isValidDate(row.date) ? row.date : '';
    const newDate = typeof newDateRaw === 'string' ? newDateRaw.trim() : '';
    if (popover) closePopover({ runCancel: false });
    if (newDate && !isValidDate(newDate)) {
      updateDateDomFromState(rowId);
      return;
    }
    if (newDate === oldDate) {
      updateDateDomFromState(rowId);
      return;
    }

    const at = nowIso();

    if (!newDate) {
      const before = cloneBookState();
      for (const col of p.columns) {
        if (!hasWork(row, col.id)) continue;
        const cell = row.cells[col.id];
        cell.endDate = '';
        pushHistory(cell, 'rescheduled', `Start date cleared (was ${fmtDateShort(oldDate)}); event is now undated.`, state.user, at);
        touchAudit(cell, state.user, at);
      }
      row.date = '';
      touchAudit(row, state.user, at);
      pushUndo('date clear', before);
      updateDateDomFromState(rowId);
      renderEditor();
      renderGantt({ preserveScroll: true });
      markDirty();
      return;
    }

    const hasAnyWork = rowHasWorks(p, row);
    if (!oldDate || !hasAnyWork) {
      const before = cloneBookState();
      row.date = newDate;
      if (!oldDate) {
        for (const col of p.columns) {
          if (!hasWork(row, col.id)) continue;
          const cell = row.cells[col.id];
          cell.endDate = '';
          pushHistory(cell, 'rescheduled', `Scheduled on ${fmtDateShort(newDate)}.`, state.user, at);
          touchAudit(cell, state.user, at);
        }
      }
      touchAudit(row, state.user, at);
      pushUndo('date change', before);
      updateDateDomFromState(rowId);
      renderEditor();
      renderGantt({ preserveScroll: true });
      markDirty();
      return;
    }

    const delta = diffDays(oldDate, newDate);
    const chainIds = computeChainRowIds(p, rowId);
    const chainRows = Array.from(chainIds)
      .filter((id) => id !== rowId)
      .map((id) => getRow(p, id))
      .filter(Boolean);
    const laterRows = getLaterRows(p, rowId, oldDate);
    const pop = {
      type: 'reschedule',
      key: `rs:${rowId}:${newDate}`,
      className: 'popover-reschedule',
      anchorEl,
      projectId: p.id,
      rowId,
      oldDate,
      newDate,
      delta,
      directWorks: countRowWorks(row),
      chainRowCount: chainRows.length,
      chainWorkCount: chainRows.reduce((n, r) => n + countRowWorks(r), 0),
      laterRowCount: laterRows.length,
      laterWorkCount: laterRows.reduce((n, r) => n + countRowWorks(r), 0),
      onCancel: () => updateDateDomFromState(rowId),
      render: () => rescheduleHTML(pop),
    };
    previewDateInDom(rowId, newDate);
    openPopover(pop, anchorEl);
  }

  function applyReschedule(pop, scope) {
    if (!ensureCanEdit()) return;
    const p = getProject(pop.projectId);
    if (!p || !pop) {
      closePopover({ runCancel: false });
      return;
    }
    let rowIds;
    if (scope === 'later') {
      rowIds = new Set([pop.rowId, ...getLaterRows(p, pop.rowId, pop.oldDate).map((r) => r.id)]);
    } else {
      rowIds = computeChainRowIds(p, pop.rowId);
    }
    const at = nowIso();
    const user = state.user;
    const before = cloneBookState();
    let movedRows = 0;
    let movedWorks = 0;
    for (const rid of rowIds) {
      const row = getRow(p, rid);
      if (!row) continue;
      let newRowDate;
      if (rid === pop.rowId) newRowDate = pop.newDate;
      else if (isValidDate(row.date)) newRowDate = addDays(row.date, pop.delta);
      else continue;
      const oldRowDate = row.date;
      row.date = newRowDate;
      for (const col of p.columns) {
        if (!hasWork(row, col.id)) continue;
        const cell = row.cells[col.id];
        const oldEnd = eventEndDate(oldRowDate, cell);
        let newEnd = '';
        if (oldEnd) {
          const shifted = addDays(oldEnd, pop.delta);
          if (shifted > newRowDate && diffDays(newRowDate, shifted) + 1 <= MAX_EVENT_DAYS) newEnd = shifted;
        }
        cell.endDate = newEnd;
        let detail = `Dates moved ${fmtDateShort(oldRowDate)} → ${fmtDateShort(newRowDate)}`;
        if (newEnd && newEnd !== newRowDate) detail += `; ends ${fmtDateShort(newEnd)}`;
        detail += '.';
        pushHistory(cell, 'rescheduled', detail, user, at);
        touchAudit(cell, user, at);
      }
      touchAudit(row, user, at);
      movedRows += 1;
      movedWorks += countRowWorks(row);
    }
    if (movedRows > 0) pushUndo('reschedule', before);
    closePopover({ runCancel: false });
    hideTooltip();
    renderEditor();
    renderGantt({ preserveScroll: true });
    markDirty();
    showToast(`Rescheduled ${movedRows} row${movedRows === 1 ? '' : 's'} · ${movedWorks} task${movedWorks === 1 ? '' : 's'} by ${daysLabel(pop.delta)} in “${p.name}”`);
  }

  /* ---- Predecessor panel ---- */

  function listNamedWorks(project) {
    const out = [];
    if (!project) return out;
    project.rows.forEach((row, ri) => {
      project.columns.forEach((col, ci) => {
        const cell = row.cells?.[col.id];
        const val = cellValue(row, col.id).trim();
        if (!val) return;
        const date = isValidDate(row.date) ? row.date : '';
        out.push({
          key: workKey(row.id, col.id),
          rowId: row.id,
          colId: col.id,
          rowIndex: ri,
          colIndex: ci,
          colName: col.name,
          value: val,
          date,
          endDate: date ? (eventEndDate(date, cell) || date) : '',
        });
      });
    });
    return out;
  }

  function successorKeysFrom(project, startKey) {
    const succ = new Map();
    for (const r of project.rows) {
      for (const c of project.columns) {
        if (!hasWork(r, c.id)) continue;
        const cell = r.cells[c.id];
        const wk = workKey(r.id, c.id);
        for (const pr of cell.predecessors || []) {
          if (!succ.has(pr.key)) succ.set(pr.key, new Set());
          succ.get(pr.key).add(wk);
        }
      }
    }
    const seen = new Set();
    const stack = Array.from(succ.get(startKey) || []);
    while (stack.length) {
      const k = stack.pop();
      if (seen.has(k)) continue;
      seen.add(k);
      for (const nxt of succ.get(k) || []) {
        if (!seen.has(nxt)) stack.push(nxt);
      }
    }
    return seen;
  }

  function workOrderPosition(project, rowId, colId) {
    if (!project) return -1;
    const ri = project.rows.findIndex((r) => r.id === rowId);
    if (ri < 0) return -1;
    const ci = project.columns.findIndex((c) => c.id === colId);
    if (ci < 0) return -1;
    return ri * project.columns.length + ci;
  }

  // Undated fallback: earlier in the editor grid means a row above, or an earlier
  // task column in the same row. Dated events compare by date instead (same day allowed).
  function workComesBefore(project, rowId, colId, otherRowId, otherColId) {
    const pos = workOrderPosition(project, rowId, colId);
    const otherPos = workOrderPosition(project, otherRowId, otherColId);
    return pos >= 0 && otherPos >= 0 && pos < otherPos;
  }

  function candidateIsEligible(project, targetKey, candKey) {
    if (!project || candKey === targetKey) return false;
    const { rowId, colId } = parseWorkKey(candKey);
    const srow = getRow(project, rowId);
    if (!srow || !hasWork(srow, colId)) return false;
    const t = parseWorkKey(targetKey);
    const trow = getRow(project, t.rowId);
    const tcell = trow?.cells?.[t.colId];
    if (!trow || !tcell || !tcell.value?.trim()) return false;
    // Predecessors are events on or before the target's date (same-day events are allowed
    // regardless of row/column order). Undated rows keep the old grid-order fallback.
    const candDate = isValidDate(srow.date) ? srow.date : '';
    const targetDate = isValidDate(trow.date) ? trow.date : '';
    if (candDate && targetDate) {
      if (candDate > targetDate) return false;
    } else if (!workComesBefore(project, rowId, colId, t.rowId, t.colId)) {
      return false;
    }
    if ((tcell.predecessors || []).some((pr) => pr.key === candKey)) return false;
    if (successorKeysFrom(project, targetKey).has(candKey)) return false;
    return true;
  }

  function predecessorSearchText(w) {
    const startText = w.date ? fmtDateShort(w.date) : '';
    const endText = w.endDate ? fmtDateShort(w.endDate) : '';
    return [w.colName, w.value, `row ${w.rowIndex + 1}`, w.date || '', startText, endText]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function eventHistoryMeta(action) {
    if (action === 'created') return { label: 'CREATED', sign: '+' };
    if (action === 'renamed') return { label: 'RENAMED', sign: '~' };
    if (action === 'cleared') return { label: 'CLEARED', sign: '−' };
    if (action === 'done') return { label: 'MARKED DONE', sign: '✓' };
    if (action === 'reopened') return { label: 'REOPENED', sign: '↺' };
    if (action === 'ends') return { label: 'END DATE', sign: '▸' };
    if (action === 'rescheduled') return { label: 'RESCHEDULED', sign: '↦' };
    if (action === 'predecessor-added') return { label: 'ANCESTOR ADDED', sign: '+' };
    if (action === 'predecessor-removed') return { label: 'ANCESTOR REMOVED', sign: '−' };
    return { label: 'UPDATED', sign: '·' };
  }

  // Older audit records used the word "predecessor"; display them with the corrected
  // terminology ("ancestor") without rewriting stored history.
  function ancestorizeText(text) {
    return String(text || '')
      .replace(/\bPredecessors\b/g, 'Ancestors')
      .replace(/\bpredecessors\b/g, 'ancestors')
      .replace(/\bPredecessor\b/g, 'Ancestor')
      .replace(/\bpredecessor\b/g, 'ancestor');
  }

  function eventHistoryDetail(project, h) {
    if (h.detail) return ancestorizeText(h.detail);
    if (h.action === 'predecessor-added' || h.action === 'predecessor-removed') {
      const verb = h.action === 'predecessor-added' ? 'added' : 'removed';
      const label = h.predLabel || (h.predKey ? workLabelForKey(project, h.predKey) : 'Removed event');
      return `Ancestor ${verb} · ${label}.`;
    }
    return 'Updated.';
  }

  function predecessorPanelHTML(pop) {
    const p = activeProject();
    if (!p) return '';
    const row = getRow(p, pop.rowId);
    const col = getColumn(p, pop.colId);
    if (!row || !col) return '';
    const rowIndex = p.rows.findIndex((r) => r.id === pop.rowId);
    const cell = row.cells?.[col.id];
    const value = cell?.value?.trim() || '';
    const targetKey = workKey(row.id, col.id);
    const preds = cell?.predecessors || [];
    const hist = [...(cell?.history || [])].reverse();
    const dateText = isValidDate(row.date) ? fmtDateShort(row.date) : 'No date';
    const ro = isReadOnly();
    const isDone = cell?.done === true && !!value;
    const doneWhen = isDone && cell?.doneAt ? fmtDateTime(cell.doneAt) : '';
    const doneBy = isDone && cell?.doneByUsername ? cell.doneByUsername : '';
    let doneMeta;
    if (isDone) doneMeta = `Completed${doneWhen ? ` ${doneWhen}` : ''}${doneBy ? ` by ${doneBy}` : ''}.${ro ? '' : ' Untick to reopen.'}`;
    else if (!value) doneMeta = 'Add a task name first.';
    else if (ro) doneMeta = 'This event is not marked done.';
    else doneMeta = 'Tick to mark this event complete.';
    const doneBlock = `<div class="pred-done-section">
        <label class="pred-done ${isDone ? 'is-checked' : ''} ${!value || ro ? 'is-disabled' : ''}">
          <input type="checkbox" class="pred-done-check" data-done-check data-row-id="${escAttr(row.id)}" data-col-id="${escAttr(col.id)}" ${isDone ? 'checked' : ''} ${!value || ro ? 'disabled' : ''} aria-label="Mark task as done">
          <span class="pred-done-box" aria-hidden="true">${doneCheckSvg()}</span>
          <span class="pred-done-copy">
            <span class="pred-done-label">MARK AS DONE</span>
            <span class="pred-done-meta">${esc(doneMeta)}</span>
          </span>
        </label>
      </div>`;

    const predItems = preds.map((pr) => {
      const label = workLabelForKey(p, pr.key);
      const anchor = pr.anchor === 'end' ? 'end' : 'start';
      const anchorLabel = anchor === 'end' ? 'END DATE' : 'START DATE';
      const removeBtn = ro
        ? ''
        : `<button type="button" class="pred-remove" data-action="pred-remove" data-pred-key="${escAttr(pr.key)}" aria-label="Remove ancestor ${escAttr(label)}" title="Remove ancestor">×</button>`;
      return `<div class="pred-item">
        <div class="pred-item-main">
          <div class="pred-item-name"><span class="pred-anchor-tag ${anchor === 'end' ? 'is-end' : 'is-start'}">${anchorLabel}</span>${esc(label)}</div>
          <div class="pred-item-meta">ADDED ${esc(fmtDateTime(pr.addedAt))}<br>BY ${esc(pr.addedByUsername || 'unknown')} · ID ${esc(fmtUserRef(pr.addedBy || 'unknown'))}</div>
        </div>
        ${removeBtn}
      </div>`;
    }).join('');

    const managePredHTML = ro
      ? ''
      : `<div class="pred-add-open-row">
          <button type="button" class="btn-mini btn-dark btn-add-pred" data-action="pred-manage-open">MANAGE ANCESTORS</button>
          <span class="pred-add-hint-inline">Open manager to add or remove</span>
        </div>`;

    let historyHTML = '';
    if (!hist.length) {
      historyHTML = `<div class="pred-empty">No history recorded for this event yet.</div>`;
    } else if (!pop.historyOpen) {
      historyHTML = `<button type="button" class="btn-mini history-toggle-btn" data-action="pred-history-toggle" aria-expanded="false">SHOW ${hist.length} HISTORY ENTRIES ▾</button>`;
    } else {
      const items = hist.map((h) => {
        const meta = eventHistoryMeta(h.action);
        const removed = h.action === 'cleared' || h.action === 'predecessor-removed' || h.action === 'reopened';
        const doneEntry = h.action === 'done';
        return `<div class="history-item ${removed ? 'is-removed' : 'is-added'} ${doneEntry ? 'is-done' : ''}">
          <div class="history-action"><span class="h-sign">${meta.sign}</span><span>${meta.label}</span></div>
          <div class="history-label">${esc(eventHistoryDetail(p, h))}</div>
          <div class="history-meta">${esc(fmtDateTime(h.at))}<br>BY ${esc(h.byUsername || 'unknown')} · ID ${esc(fmtUserRef(h.by || 'unknown'))}</div>
        </div>`;
      }).join('');
      historyHTML = `<div class="history-list">${items}</div><div class="history-hide-row"><button type="button" class="btn-mini" data-action="pred-history-toggle" aria-expanded="true">HIDE HISTORY ▴</button></div>`;
    }

    return `<div class="popover-head">
        <span class="popover-head-title">EVENT MENU</span>
        <button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button>
      </div>
      <div class="pred-context">
        <div class="pred-context-title">${value ? `“${esc(truncate(value, 64))}”` : 'Unnamed task'}</div>
        <div class="pred-context-meta">PROJECT / ${esc(p.name)} · ${esc(col.name)} · ROW ${rowIndex + 1} · ${esc(dateText)}</div>
      </div>
      ${doneBlock}
      <div class="pred-section">
        <div class="pred-section-head"><span>ANCESTORS</span><span class="pred-count">${preds.length}</span></div>
        ${ro
          ? (preds.length ? `<div class="pred-list">${predItems}</div>` : `<div class="pred-empty">No ancestors linked.</div>`)
          : managePredHTML}
      </div>
      <div class="pred-section">
        <div class="pred-section-head"><span>EVENT HISTORY</span><span class="pred-count">${hist.length}</span></div>
        ${historyHTML}
      </div>`;
  }

  // Dedicated Ancestor Manager panel (opened from MANAGE ANCESTORS / Alt+A).
  // Shows the selected predecessors (with remove) plus the searchable add list.
  function predecessorManagerPanelHTML(pop) {
    const p = activeProject();
    if (!p) return '';
    const row = getRow(p, pop.rowId);
    const col = getColumn(p, pop.colId);
    if (!row || !col) return '';
    const rowIndex = p.rows.findIndex((r) => r.id === pop.rowId);
    const cell = row.cells?.[col.id];
    const value = cell?.value?.trim() || '';
    const targetKey = workKey(row.id, col.id);
    const preds = cell?.predecessors || [];
    const dateText = isValidDate(row.date) ? fmtDateShort(row.date) : 'No date';
    const ro = isReadOnly();
    const predItems = preds.map((pr) => {
      const label = workLabelForKey(p, pr.key);
      const anchor = pr.anchor === 'end' ? 'end' : 'start';
      const anchorLabel = anchor === 'end' ? 'END DATE' : 'START DATE';
      const removeBtn = ro
        ? ''
        : `<button type="button" class="pred-remove" data-action="pred-remove" data-pred-key="${escAttr(pr.key)}" aria-label="Remove ancestor ${escAttr(label)}" title="Remove ancestor">×</button>`;
      return `<div class="pred-item">
        <div class="pred-item-main">
          <div class="pred-item-name"><span class="pred-anchor-tag ${anchor === 'end' ? 'is-end' : 'is-start'}">${anchorLabel}</span>${esc(label)}</div>
          <div class="pred-item-meta">ADDED ${esc(fmtDateTime(pr.addedAt))}<br>BY ${esc(pr.addedByUsername || 'unknown')} · ID ${esc(fmtUserRef(pr.addedBy || 'unknown'))}</div>
        </div>
        ${removeBtn}
      </div>`;
    }).join('');
    const selectedHTML = preds.length
      ? `<div class="pred-list">${predItems}</div>`
      : `<div class="pred-empty">No ancestors selected yet.${ro ? '' : ' Tick events below or click an eligible cell in the editor.'}</div>`;
    const candidates = value ? listNamedWorks(p).filter((w) => candidateIsEligible(p, targetKey, w.key)) : [];
    const query = String(pop.search || '').trim().toLowerCase();
    const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
    let visibleCount = 0;
    const items = candidates
      .map((w, idx) => {
        const startText = w.date ? fmtDateShort(w.date) : 'No date';
        const endText = w.endDate ? fmtDateShort(w.endDate) : 'No date';
        const hay = predecessorSearchText(w);
        const match = tokens.every((tok) => hay.includes(tok));
        if (match) visibleCount += 1;
        return `<div class="pred-cand" data-pred-search="${escAttr(hay)}"${match ? '' : ' hidden'}>
          <input type="checkbox" class="pred-check" id="pred-check-${idx}" value="${escAttr(w.key)}">
          <div class="pred-cand-main">
            <label class="pred-cand-label" for="pred-check-${idx}">
              <span class="pred-cand-name">${esc(w.colName)} · “${esc(truncate(w.value, 40))}”</span>
              <span class="pred-cand-meta">ROW ${w.rowIndex + 1} · ${w.date ? `START ${esc(startText)} · END ${esc(endText)}` : 'NO DATE'}</span>
            </label>
            <div class="pred-anchor-row" role="radiogroup" aria-label="Use which date of ${escAttr(w.colName)} ${escAttr(truncate(w.value, 30))}">
              <span class="pred-anchor-caption">USE DATE</span>
              <label class="pred-anchor-opt"><input type="radio" class="pred-anchor-radio" name="pred-anchor-${idx}" value="start" checked><span>START · ${esc(startText)}</span></label>
              <label class="pred-anchor-opt"><input type="radio" class="pred-anchor-radio" name="pred-anchor-${idx}" value="end"><span>END · ${esc(endText)}</span></label>
            </div>
          </div>
        </div>`;
      })
      .join('');
    let addBodyHTML = '';
    if (ro) {
      addBodyHTML = '';
    } else if (!value) {
      addBodyHTML = `<div class="pred-empty pred-add-locked">Type a task name in this cell first. Ancestor events can only be linked to a named task.</div>`;
    } else if (candidates.length) {
      addBodyHTML = `<div class="pred-search">
          <input type="search" class="pred-search-input" id="pred-search" name="pred-search" placeholder="Search events…" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Search ancestor events" value="${escAttr(pop.search || '')}">
        </div>
        <div class="pred-candidates">${items}<div class="pred-search-empty" data-pred-search-empty${visibleCount ? ' hidden' : ''}>No events match your search.</div></div>
        <div class="pred-add-hint">Tick one or several events (dated on or before this event), choose START or END date, then press Enter or ADD SELECTED. You can also click an eligible cell directly. Clicking empty space closes this panel. Drag the header to move it. Links stay inside this project.</div>
        <div class="pred-add-actions">
          <button type="button" class="btn-mini btn-dark" data-action="pred-add-selected" data-pred-add disabled>ADD SELECTED</button>
          <button type="button" class="btn-mini" data-action="pred-add-cancel">CLOSE</button>
        </div>`;
    } else {
      addBodyHTML = `<div class="pred-empty pred-add-locked">No eligible events left. Only named events dated on or before this event (and not already ancestors) can be added as ancestors.</div>
        <div class="pred-add-actions"><button type="button" class="btn-mini" data-action="pred-add-cancel">CLOSE</button></div>`;
    }
    const addSectionHTML = ro
      ? ''
      : `<div class="pred-add-panel pred-manager-add">
          <div class="pred-add-title"><span>ADD ANCESTOR</span><span class="pred-count" data-pred-search-count>${visibleCount}</span></div>
          ${addBodyHTML}
        </div>`;
    return `<div class="popover-head">
        <span class="popover-head-title">ANCESTOR MANAGER</span>
        <button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button>
      </div>
      <div class="pred-context">
        <div class="pred-context-title">${value ? `Ancestors of “${esc(truncate(value, 64))}”` : 'Unnamed task'}</div>
        <div class="pred-context-meta">PROJECT / ${esc(p.name)} · ${esc(col.name)} · ROW ${rowIndex + 1} · ${esc(dateText)}</div>
      </div>
      <div class="popover-body pred-add-body">
        <div class="pred-add-panel pred-manager-selected">
          <div class="pred-add-title"><span>SELECTED ANCESTORS</span><span class="pred-count">${preds.length}</span></div>
          ${selectedHTML}
        </div>
        ${addSectionHTML}
      </div>`;
  }

  function applyPredecessorSearchFilter(query) {
    if (!popover || popover.type !== 'predadd') return;
    popover.search = String(query ?? '');
    const panel = popoverRoot().firstElementChild;
    if (!panel) return;
    const tokens = popover.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let visible = 0;
    for (const card of $$('.pred-cand', panel)) {
      const hay = card.dataset.predSearch || '';
      const match = tokens.every((tok) => hay.includes(tok));
      card.hidden = !match;
      if (match) visible += 1;
    }
    const countEl = panel.querySelector('[data-pred-search-count]');
    if (countEl) countEl.textContent = String(visible);
    const emptyEl = panel.querySelector('[data-pred-search-empty]');
    if (emptyEl) emptyEl.hidden = visible > 0;
  }

  function focusPredecessorSearch() {
    requestAnimationFrame(() => {
      const input = $('#pred-search');
      if (!input) return;
      input.focus({ preventScroll: true });
      try {
        input.select();
      } catch {
        /* ignore */
      }
    });
  }

  function selectedPredecessorPicks() {
    const panel = popoverRoot().firstElementChild;
    if (!panel) return [];
    return $$('.pred-check:checked', panel).map((c) => {
      const card = c.closest('.pred-cand');
      const anchor = card?.querySelector('.pred-anchor-radio:checked')?.value === 'end' ? 'end' : 'start';
      return { key: c.value, anchor };
    });
  }

  function acceptSelectedPredecessors({ closeAfter = false } = {}) {
    if (!popover || popover.type !== 'predadd') return false;
    const picks = selectedPredecessorPicks();
    if (!picks.length) return false;
    const added = addPredecessors(popover, picks);
    if (!added) return false;
    popover.addedAny = true;
    markDirty();
    queueGanttChartRender();
    if (closeAfter) {
      closePopover({ runCancel: false });
    } else {
      rerenderPopoverPreservingScroll();
    }
    return true;
  }

  // While the Add Predecessor panel is active, clicking an eligible named task cell
  // (dated on or before the target) adds it as a predecessor (START date) and keeps
  // the panel open. Later, undated-empty or already-linked cells are ignored.
  function handlePredecessorCellPick(cellEl) {
    if (!popover || popover.type !== 'predadd' || isReadOnly()) return false;
    if (!cellEl || !cellEl.classList.contains('work-cell')) return false;
    const p = activeProject();
    if (!p) return false;
    const rowId = cellEl.dataset.rowId || '';
    const colId = cellEl.dataset.colId || '';
    if (!rowId || !colId) return false;
    const targetKey = workKey(popover.rowId, popover.colId);
    const key = workKey(rowId, colId);
    if (!candidateIsEligible(p, targetKey, key)) return false;
    const added = addPredecessors(popover, [{ key, anchor: 'start' }]);
    if (!added) return false;
    popover.addedAny = true;
    markDirty();
    rerenderPopoverPreservingScroll();
    queueGanttChartRender();
    return true;
  }

  function openPredecessorManager(rowId, colId, anchorEl = null) {
    const p = activeProject();
    const row = getRow(p, rowId);
    const col = getColumn(p, colId);
    if (!p || !row || !col) return false;
    const key = `predadd:${rowId}:${colId}`;
    if (popover && popover.type === 'predadd' && popover.key === key) {
      focusPredecessorSearch();
      return true;
    }
    const anchor = anchorEl || cellElForRef({ kind: 'work', rowId, colId })?.querySelector('.menu-btn') || document.body;
    const pop = {
      type: 'predadd',
      key,
      rowId,
      colId,
      anchorEl: anchor,
      className: 'popover-pred popover-predadd',
      search: '',
      addedAny: false,
      render: () => predecessorManagerPanelHTML(pop),
    };
    openPopover(pop, anchor);
    focusPredecessorSearch();
    return true;
  }

  function openPredecessorForSelected({ adding = false } = {}) {
    const p = activeProject();
    const ref = normalizedCellSelection(p);
    if (!p || !ref || ref.kind !== 'work') return false;
    const cellEl = cellElForRef(ref);
    const btn = cellEl?.querySelector('.menu-btn');
    if (!cellEl || !btn) return false;
    if (adding) return openPredecessorManager(ref.rowId, ref.colId, btn);
    const key = `${ref.rowId}:${ref.colId}`;
    if (popover && popover.type === 'predecessor' && popover.key === key) return true;
    closePopover({ runCancel: false });
    togglePredecessorPanel(ref.rowId, ref.colId, btn);
    return true;
  }

  function setCellDone(rowId, colId, done) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    if (!p) return;
    const row = getRow(p, rowId);
    const col = getColumn(p, colId);
    const cell = row?.cells?.[colId];
    if (!row || !col || !cell || !(cell.value || '').trim()) {
      showToast('Add a task name first.');
      if (popover && popover.type === 'predecessor') rerenderPopoverPreservingScroll();
      return;
    }
    const next = done === true;
    if ((cell.done === true) === next) return;
    const before = cloneBookState();
    const at = nowIso();
    const user = state.user;
    if (next) {
      cell.done = true;
      cell.doneAt = at;
      cell.doneBy = user?.id || '';
      cell.doneByUsername = user?.username || '';
      pushHistory(cell, 'done', `Event “${truncate(cell.value.trim(), 48)}” marked as done.`, user, at);
    } else {
      cell.done = false;
      cell.doneAt = '';
      cell.doneBy = '';
      cell.doneByUsername = '';
      pushHistory(cell, 'reopened', `Event “${truncate(cell.value.trim(), 48)}” reopened — no longer done.`, user, at);
    }
    touchAudit(cell, user, at);
    updateWorkCellAuditDom(rowId, colId, cell);
    refreshEditorNote();
    pushUndo(next ? 'mark as done' : 'reopen task', before);
    queueGanttChartRender();
    markDirty();
    if (popover && popover.type === 'predecessor') rerenderPopoverPreservingScroll();
    showToast(next ? 'Marked as done.' : 'Reopened.');
  }

  function togglePredecessorPanel(rowId, colId, anchorEl) {
    const key = `${rowId}:${colId}`;
    if (popover && popover.type === 'predecessor' && popover.key === key) {
      closePopover();
      return;
    }
    const pop = {
      type: 'predecessor',
      key,
      rowId,
      colId,
      anchorEl,
      className: 'popover-pred',
      historyOpen: false,
      render: () => predecessorPanelHTML(pop),
    };
    openPopover(pop, anchorEl);
  }

  function updateWorkCellAuditDom(rowId, colId, cell) {
    const cellEl = document.querySelector(`.work-cell[data-row-id="${cssEscape(rowId)}"][data-col-id="${cssEscape(colId)}"]`);
    if (!cellEl) return;
    const input = cellEl.querySelector('[data-work-input]');
    const value = cell?.value?.trim() || '';
    if (input) {
      if (document.activeElement !== input) input.value = cell?.value || '';
    }
    cellEl.classList.toggle('has-value', !!value);
    syncWorkCellDoneDom(cellEl, cell);
    if (cell && (cell.updatedAt || cell.createdAt)) {
      const project = activeProject();
      cellEl.dataset.tip = taskCellTip(project, rowId, colId, cell);
    } else {
      delete cellEl.dataset.tip;
    }
  }

  function addPredecessors(pop, picks) {
    if (!ensureCanEdit()) return 0;
    const p = activeProject();
    if (!p) return 0;
    const row = getRow(p, pop.rowId);
    const col = getColumn(p, pop.colId);
    if (!row || !col) return 0;
    const cell = row.cells?.[col.id];
    if (!cell || !cell.value?.trim()) return 0;
    const targetKey = workKey(pop.rowId, pop.colId);
    const at = nowIso();
    const u = state.user;
    const before = cloneBookState();
    let added = 0;
    for (const pick of picks) {
      const k = typeof pick === 'string' ? pick : pick?.key;
      if (!k || !candidateIsEligible(p, targetKey, k)) continue;
      const anchor = pick && pick.anchor === 'end' ? 'end' : 'start';
      ensureCreated(cell, u, at);
      const label = workLabelForKey(p, k);
      cell.predecessors.push({ key: k, anchor, addedAt: at, addedBy: u.id, addedByUsername: u.username });
      pushHistory(cell, 'predecessor-added', `Ancestor added · ${label} (${anchor} date)`, u, at);
      added += 1;
    }
    if (added) {
      touchAudit(cell, u, at);
      updateWorkCellAuditDom(pop.rowId, pop.colId, cell);
      pop.historyOpen = false;
      pushUndo('ancestor change', before);
    }
    return added;
  }

  function removePredecessor(pop, predKey) {
    if (!ensureCanEdit()) return false;
    const p = activeProject();
    if (!p) return false;
    const row = getRow(p, pop.rowId);
    const col = getColumn(p, pop.colId);
    const cell = row?.cells?.[col?.id];
    if (!cell) return false;
    const idx = (cell.predecessors || []).findIndex((pr) => pr.key === predKey);
    if (idx === -1) return false;
    const before = cloneBookState();
    const at = nowIso();
    const u = state.user;
    const label = workLabelForKey(p, predKey);
    const removed = cell.predecessors[idx];
    const anchor = removed?.anchor === 'end' ? 'end' : 'start';
    ensureCreated(cell, u, at);
    cell.predecessors.splice(idx, 1);
    pushHistory(cell, 'predecessor-removed', `Ancestor removed · ${label} (${anchor} date)`, u, at);
    touchAudit(cell, u, at);
    updateWorkCellAuditDom(pop.rowId, pop.colId, cell);
    pushUndo('ancestor removal', before);
    return true;
  }

  /* ---- Gantt add-project popover ---- */

  function ganttAddOptionsHTML() {
    const activeId = activeProject()?.id || '';
    const shownIds = state.ui.ganttSelected.length ? new Set(state.ui.ganttSelected) : new Set(activeId ? [activeId] : []);
    const available = getProjects().filter((p) => !shownIds.has(p.id));
    if (!available.length) {
      return `<div class="popover-head"><span class="popover-head-title">ADD PROJECT TO GANTT</span><button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button></div>
        <div class="popover-body"><div class="pred-empty">All projects are already shown in this Gantt view.</div></div>`;
    }
    const rows = available.map((p) => `<button type="button" class="add-option" data-action="gantt-multi-add" data-project-id="${escAttr(p.id)}">
        <span class="add-option-swatch" style="--swatch:${rgba(p.color, 0.82)}"></span>
        <span class="add-option-name">${esc(p.name)}</span>
        <span class="add-option-plus" aria-hidden="true">+</span>
      </button>`).join('');
    return `<div class="popover-head"><span class="popover-head-title">ADD PROJECT TO GANTT</span><button type="button" class="pop-close" data-action="popover-close" aria-label="Close">×</button></div>
      <div style="padding:4px 0">${rows}</div>`;
  }

  function toggleGanttAddPopover(anchorEl) {
    if (popover && popover.type === 'gantt-add') {
      closePopover();
      return;
    }
    const pop = {
      type: 'gantt-add',
      key: 'gantt-add',
      anchorEl,
      className: 'popover-add',
      align: 'right',
      render: () => ganttAddOptionsHTML(),
    };
    openPopover(pop, anchorEl);
  }

  /* ======================================================================
     TABS
     ====================================================================== */

  function closeTabMenu() {
    const wrap = $('#tab-menu-wrap');
    if (wrap) wrap.classList.remove('is-open');
    const trigger = $('#tab-menu-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  }

  function toggleTabMenu() {
    const wrap = $('#tab-menu-wrap');
    if (!wrap) return;
    const open = wrap.classList.toggle('is-open');
    const trigger = $('#tab-menu-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', String(open));
  }

  function renderTabs() {
    const bar = $('#tabbar');
    const book = getBook();
    if (!book) {
      bar.innerHTML = '';
      return;
    }
    const projects = getProjects();
    if (!projects.some((p) => p.id === state.ui.activeProjectId)) {
      state.ui.activeProjectId = projects[0]?.id || null;
    }
    const activeId = state.ui.activeProjectId;

    const tabs = projects.map((p) => {
      const hex = p.color || TAB_ORDER[0];
      const active = p.id === activeId;
      const bg = mixColor(hex, 0.13, DARK_BASE);
      const bgHover = mixColor(hex, 0.24, DARK_BASE);
      const bgActive = mixColor(hex, 0.4, DARK_BASE);
      const lastEdit = (!p.updatedAt || p.updatedAt === p.createdAt)
        ? ''
        : `\n\nLAST EDITED ${fmtDateTime(p.updatedAt)}\nBy ${p.updatedByUsername || 'unknown'} · ID ${fmtUserRef(p.updatedBy || 'unknown')}`;
      const renameTip = isReadOnly() ? '' : '\n\nDouble-click the name to rename.';
      const tabTip = `PROJECT TAB\nCreated ${fmtDateTime(p.createdAt)}\nBy ${p.createdByUsername || 'unknown'} · ID ${fmtUserRef(p.createdBy || 'unknown')}${lastEdit}${renameTip}`;
      const tabW = Number(p.tabWidth);
      const tabResized = Number.isFinite(tabW) && tabW > 0;
      const tabWidthStyle = tabResized ? `width:${Math.round(clamp(tabW, TAB_MIN_W, TAB_MAX_W))}px;` : '';
      return `<div class="tab ${active ? 'is-active' : ''} ${tabResized ? 'is-resized' : ''}" role="tab" aria-selected="${active}" data-project-id="${escAttr(p.id)}" data-tip="${escAttr(tabTip)}" style="--tab-color:${hex};--tab-bg:${bg};--tab-bg-hover:${bgHover};--tab-bg-active:${bgActive};--tab-swatch:${rgba(hex, 0.82)};${tabWidthStyle}">
        <span class="tab-swatch" aria-hidden="true"></span>
        <span class="tab-name" data-tab-name data-project-id="${escAttr(p.id)}">${esc(p.name)}</span>
        <button type="button" class="tab-menu-btn" data-action="tab-menu-open" data-pop-trigger data-project-id="${escAttr(p.id)}" data-tip="TAB MENU&#10;Change color, view history, remove project." aria-label="Tab menu for ${escAttr(p.name)}">${dotsIconSvg()}</button>
        <button type="button" class="tab-close" data-action="tab-close" data-project-id="${escAttr(p.id)}" aria-label="Remove project ${escAttr(p.name)}" data-tip="REMOVE PROJECT TAB&#10;Opens a warning and the removal log.">×</button>
        <span class="tab-resize" data-tab-resize="${escAttr(p.id)}" role="separator" aria-orientation="vertical" aria-label="Resize tab ${escAttr(p.name)}" data-tip="RESIZE TAB&#10;Drag left or right to resize this project tab. Double-click to reset."></span>
      </div>`;
    }).join('');
    const logCount = (book.state.removalLog || []).length;
    const role = bookRole();
    const guest = !!state.guestDemo;
    const roleText = isCloud() ? (book.isPublic && role !== 'owner' ? 'PUBLIC · LOCAL EDIT' : role.toUpperCase()) : '';
    const roleChip = isCloud() ? `<span class="tm-role is-${escAttr(role)}">${esc(roleText)}</span>` : '';
    const shareItem = isCloud() && role === 'owner'
      ? `<button type="button" class="tab-menu-item" data-action="share-book" data-book-id="${escAttr(book.id)}" role="menuitem"><span>SHARE BOOK</span><span aria-hidden="true">↗</span></button>`
      : '';
    const copyLinkItem = `<button type="button" class="tab-menu-item" data-action="copy-book-link" data-book-id="${escAttr(book.id)}" role="menuitem"><span>COPY LINK</span><span aria-hidden="true">⧉</span></button>`;
    const shortcutsItem = `<button type="button" class="tab-menu-item" data-action="open-shortcuts" role="menuitem"><span>KEYBOARD SHORTCUTS</span><span aria-hidden="true">⌨</span></button>`;
    const userName = guest ? 'PUBLIC DEMO' : state.user.username;
    const userInitial = guest ? 'D' : (state.user.username || '?').slice(0, 1).toUpperCase();
    const userSub = guest
      ? 'LOCAL DEMO · SAVED IN THIS BROWSER'
      : isCloud()
        ? `ID ${esc(fmtUserRef(state.user.id))}${state.user.email ? ` · ${esc(state.user.email)}` : ''}`
        : `ID ${esc(state.user.id)}`;
    const menuItems = guest
      ? `${currentSaveChip()}
          ${copyLinkItem}
          ${shortcutsItem}
          <button type="button" class="tab-menu-item" data-action="exit-demo" role="menuitem"><span>EXIT DEMO</span><span aria-hidden="true">↩</span></button>`
      : `${currentSaveChip()}
          ${copyLinkItem}
          ${shortcutsItem}
          ${shareItem}
          <button type="button" class="tab-menu-item" data-action="open-removal-log" role="menuitem"><span>REMOVAL LOG</span><span class="util-count">${logCount}</span></button>
          <button type="button" class="tab-menu-item" data-action="go-books" role="menuitem"><span>BACK TO BOOKS</span><span aria-hidden="true">←</span></button>
          <button type="button" class="tab-menu-item" data-action="logout" role="menuitem"><span>LOG OUT</span><span aria-hidden="true">↪</span></button>`;
    const brandTip = guest
      ? `EXIT DEMO&#10;Return to the sign-in screen.`
      : `BACK TO BOOKS&#10;Current book: ${escAttr(book.name)}&#10;Pending edits are saved first.`;

    bar.innerHTML = `<button type="button" class="brand-btn" data-action="go-books" data-tip="${brandTip}"><span class="brand-arrow" aria-hidden="true">←</span><span class="brand-text">${guest ? 'EXIT' : 'BOOKS'}</span></button>
      <div class="tab-strip" id="tab-strip" role="tablist" aria-label="Projects in ${escAttr(book.name)}">
        ${tabs}
        <button type="button" class="tab-add" data-action="add-project" data-tip="NEW PROJECT TAB&#10;Adds a project to this book. Double-click its name to rename." aria-label="New project tab">${plusIconSvg()}</button>
      </div>
      <button type="button" class="tabbar-icon-btn" data-action="open-search" data-tip="SEARCH&#10;Find projects and tasks in this book." aria-label="Search this book">${searchIconSvg()}</button>
      <button type="button" class="tabbar-icon-btn theme-toggle" data-action="toggle-theme" data-tip="THEME&#10;Switch between dark and light." aria-label="Switch theme">${themeToggleIconsHTML()}</button>
      <div class="tab-menu-wrap" id="tab-menu-wrap">
        <button type="button" class="tab-menu-trigger" id="tab-menu-trigger" data-action="toggle-tab-menu" data-state="${state.saveStatus}" aria-haspopup="menu" aria-expanded="false" aria-label="Book menu: account, save status, removal log, log out">${dotsIconSvg()}</button>
        <div class="tab-menu" id="tab-menu" role="menu">
          <div class="tab-menu-head"><span class="tab-menu-book" title="Double-click to rename">${esc(book.name)}</span><span class="tab-menu-kicker">BOOK MENU</span></div>
          <div class="tab-menu-account">
            <span class="tm-avatar" aria-hidden="true">${esc(userInitial)}</span>
            <span class="tm-user-wrap"><span class="tm-user">${esc(userName)}${roleChip}</span><span class="tm-id">${userSub}</span></span>
          </div>
          ${menuItems}
        </div>
      </div>`;
    updateSaveChip();
    refreshThemeUi();
  }

  function updateActiveTabDom() {
    const strip = $('#tab-strip');
    $$('#tabbar .tab').forEach((el) => {
      const on = el.dataset.projectId === state.ui.activeProjectId;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-selected', String(on));
      if (on && strip) {
        const sr = strip.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (er.left < sr.left) strip.scrollLeft -= sr.left - er.left + 4;
        else if (er.right > sr.right) strip.scrollLeft += er.right - sr.right + 4;
      }
    });
  }

  function setActiveProject(projectId) {
    const p = getProject(projectId);
    if (!p) return;
    if (state.ui.activeProjectId === projectId && !popover) return;
    state.ui.activeProjectId = projectId;
    // A single-project chart follows the active tab; a pinned multi-project selection
    // (2+ chips) stays intact while editor tabs change.
    if (state.ui.ganttSelected.length <= 1) state.ui.ganttSelected = [];
    state.ui.locatedWork = null;
    state.ui.selectedCell = null;
    clearRangeSelection();
    closePopover();
    closeTabMenu();
    closeMobileSheets();
    hideTooltip();
    updateActiveTabDom();
    renderEditor({ resetScroll: true });
    if (state.ui.ganttMode === 'tab' && state.ui.ganttSelected.length > 1) {
      renderGanttChart({ preserveScroll: true });
    } else {
      renderGantt({ preserveScroll: false });
    }
  }

  function addProject() {
    if (!ensureCanEdit()) return;
    const before = cloneBookState();
    closePopover();
    closeTabMenu();
    const projects = getProjects();
    const used = projects.map((p) => p.color);
    const hex = nextUnusedColor(used, TAB_ORDER);
    const project = makeProject(nextProjectName(), hex);
    projects.push(project);
    pushUndo('add project', before);
    state.ui.activeProjectId = project.id;
    if (state.ui.ganttSelected.length <= 1) state.ui.ganttSelected = [];
    state.ui.locatedWork = null;
    hideTooltip();
    renderTabs();
    renderEditor({ resetScroll: true });
    renderGantt({ preserveScroll: false });
    markDirty();
    const strip = $('#tab-strip');
    if (strip) strip.scrollLeft = strip.scrollWidth;
  }

  function beginInlineRename(labelEl, currentValue, maxLength, onFinish) {
    if (!labelEl || state.ui.renaming) return;
    state.ui.renaming = true;
    const parent = labelEl.parentNode;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-rename';
    input.value = currentValue;
    input.maxLength = maxLength;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Rename');
    parent.replaceChild(input, labelEl);
    input.focus();
    input.select();

    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      state.ui.renaming = false;
      const next = input.value.replace(/\s+/g, ' ').trim();
      onFinish(commit && next && next !== currentValue ? next : null);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
    input.addEventListener('blur', () => finish(true));
  }

  function beginTabRename(projectId) {
    if (!ensureCanEdit()) return;
    const p = getProject(projectId);
    if (!p) return;
    const label = document.querySelector(`.tab-name[data-project-id="${cssEscape(projectId)}"]`);
    if (!label) return;
    const before = cloneBookState();
    closePopover();
    beginInlineRename(label, p.name, 40, (next) => {
      if (next) {
        const oldName = p.name;
        pushUndo('project rename', before);
        p.name = next;
        touchAudit(p);
        pushHistory(p, 'renamed', `Renamed from “${truncate(oldName, 28)}” to “${truncate(next, 28)}”.`);
        markDirty();
      }
      renderTabs();
      if (next) {
        renderEditor();
        renderGantt({ preserveScroll: true });
      } else {
        updateActiveTabDom();
      }
    });
  }

  function beginBookRename(labelEl) {
    const book = state.activeBook;
    if (!book || state.ui.renaming) return;
    if (isReadOnly()) {
      ensureCanEdit();
      renderTabs();
      return;
    }
    beginInlineRename(labelEl, book.name, 60, (next) => {
      if (!next || next === book.name) {
        renderTabs();
        return;
      }
      applyBookRename(book, next);
    });
  }

  async function applyBookRename(book, next) {
    try {
      if (isLocalDemo()) {
        // Public demo sandbox: keep the rename in this browser's demo draft only.
        book.name = next;
        markDirty();
        await saveAllNow();
        if (state.saveStatus === 'error') {
          renderTabs();
          showToast('Could not store the demo changes in this browser.');
          return;
        }
      } else if (isCloud()) {
        await saveAllNow();
        if (state.activeBook !== book) return;
        if (state.saveStatus === 'error') {
          renderTabs();
          showToast('Could not save changes before renaming this book.');
          return;
        }
        const res = await cloud().renameBook(book.id, next);
        book.name = next;
        if (res) {
          if (res.version) book.version = res.version;
          if (res.updatedAt) book.updatedAt = res.updatedAt;
          book.updatedBy = res.updatedBy || state.user?.id || '';
          book.updatedByUsername = res.updatedByUsername || state.user?.username || '';
        }
      } else {
        const res = await api(`/api/books/${encodeURIComponent(book.id)}`, {
          method: 'PUT',
          body: { name: next },
        });
        book.name = next;
        if (res) {
          if (res.updatedAt) book.updatedAt = res.updatedAt;
          book.updatedBy = res.updatedBy || state.user?.id || '';
          book.updatedByUsername = res.updatedByUsername || state.user?.username || '';
        }
      }
      const entry = state.books.find((b) => b.id === book.id);
      if (entry) {
        entry.name = book.name;
        if (book.updatedAt) entry.updatedAt = book.updatedAt;
        if (book.updatedBy) entry.updatedBy = book.updatedBy;
        if (book.updatedByUsername) entry.updatedByUsername = book.updatedByUsername;
      }
      if (state.activeBook === book) {
        renderTabs();
        showToast('Book renamed.');
      }
    } catch (err) {
      if (state.activeBook === book) renderTabs();
      if (err.status === 401) handleSessionLost();
      else showToast(err.message || 'Could not rename book.');
    }
  }

  /* ======================================================================
     EDITOR
     ====================================================================== */

  function warnIconSvg() {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6 15 14H1L8 1.6Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="miter"/><rect x="7.2" y="5.6" width="1.6" height="4.4" fill="currentColor"/><rect x="7.2" y="11.1" width="1.6" height="1.5" fill="currentColor"/></svg>';
  }

  function dotsIconSvg() {
    return '<svg viewBox="0 0 4 18" aria-hidden="true"><circle cx="2" cy="2" r="1.7"/><circle cx="2" cy="9" r="1.7"/><circle cx="2" cy="16" r="1.7"/></svg>';
  }

  function plusIconSvg() {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 1h2v6h6v2H9v6H7V9H1V7h6V1Z" fill="currentColor"/></svg>';
  }

  function calendarIconSvg() {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="11.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="1.5" y="3" width="13" height="3.4" fill="currentColor"/><rect x="4" y="1.2" width="1.5" height="3.2" fill="currentColor"/><rect x="10.5" y="1.2" width="1.5" height="3.2" fill="currentColor"/><rect x="4" y="8.4" width="2" height="2" fill="currentColor"/><rect x="7" y="8.4" width="2" height="2" fill="currentColor"/><rect x="10" y="8.4" width="2" height="2" fill="currentColor"/></svg>';
  }

  function trashIconSvg() {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3.5" width="12" height="1.8" fill="currentColor"/><rect x="6" y="1.5" width="4" height="2" fill="currentColor"/><path d="M3.7 6.5h8.6l-.8 8H4.5l-.8-8Z" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="6.2" y="8.4" width="1.2" height="4" fill="currentColor"/><rect x="8.6" y="8.4" width="1.2" height="4" fill="currentColor"/></svg>';
  }

  function computeConflictMap(bookState) {
    const groups = new Map();
    for (const p of bookState?.projects || []) {
      for (const row of p.rows || []) {
        if (!isValidDate(row.date)) continue;
        for (const col of p.columns || []) {
          const cell = row.cells?.[col.id];
          const value = (cell?.value || '').trim();
          if (!value) continue;
          const fullKey = `${p.id}:${row.id}:${col.id}`;
          const item = {
            fullKey,
            projectId: p.id,
            projectName: p.name,
            rowId: row.id,
            colId: col.id,
            colName: col.name,
            value,
            date: row.date,
          };
          if (!groups.has(row.date)) groups.set(row.date, []);
          groups.get(row.date).push(item);
        }
      }
    }
    const conflicts = new Map();
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      for (const item of list) {
        const others = list.filter((o) => o.projectId !== item.projectId);
        if (others.length) conflicts.set(item.fullKey, others);
      }
    }
    return conflicts;
  }

  function conflictTip(list, date) {
    const lines = list.map((c) => `• ${c.projectName} / ${c.colName}: “${truncate(c.value, 42)}”`);
    return `DATE COLLISION\nSame date (${fmtDateShort(date)}) is also used in:\n${lines.join('\n')}\nClick the warning to pin.`;
  }

  function conflictBtnHTML(list, date) {
    if (!list || !list.length) return '';
    const tip = conflictTip(list, date);
    return `<button type="button" class="conflict-btn" data-conflict-btn data-tip="${escAttr(tip)}" aria-label="Date collision with ${list.length} task${list.length === 1 ? '' : 's'} in other projects. Click to view.">${warnIconSvg()}</button>`;
  }

  function editorGridTemplate(project) {
    const dateW = Math.round(Number(project.dateWidth) || 124);
    const endsW = Math.round(Number(project.endsWidth) || 88);
    const parts = [`${dateW}px`];
    for (const c of project.columns) {
      parts.push(`${Math.round(Number(c.width) || 200)}px`, `${endsW}px`);
    }
    parts.push('42px');
    return parts.join(' ');
  }

  function taskCellTip(project, rowId, colId, cell) {
    let tip = auditTip('TASK CELL', cell);
    if (cell?.done === true) {
      const when = cell.doneAt ? ` · ${fmtDateTime(cell.doneAt)}` : '';
      const who = cell.doneByUsername ? ` · by ${cell.doneByUsername}` : '';
      tip += `\n\nSTATUS\n✓ DONE${when}${who}`;
    }
    const preds = cell?.predecessors || [];
    if (project && rowId && colId) {
      tip += `\n\nANCESTORS\n${preds.length ? preds.map((pr) => `• ${pr.anchor === 'end' ? 'END' : 'START'} · ${workLabelForKey(project, pr.key)}`).join('\n') : '• none'}`;
    }
    return tip;
  }

  function endsState(row, cell) {
    const hasDate = isValidDate(row?.date);
    const trimmed = (cell?.value || '').trim();
    const endDate = hasDate ? eventEndDate(row.date, cell) : '';
    const spanDays = endDate ? diffDays(row.date, endDate) + 1 : 1;
    const disabled = !hasDate || !trimmed;
    let tip;
    if (disabled) tip = 'EVENT END\nAdd a start date and a task name first.';
    else if (endDate) tip = `EVENT END\nEnds ${fmtDateWithDay(endDate)} · ${spanDays}-day event. Click to change.`;
    else tip = 'EVENT END\nSame day as the start date. Click to set a later end date.';
    return {
      endDate,
      label: endDate ? fmtDateWithDay(endDate) : '—',
      dateText: endDate ? fmtDateShort(endDate) : '',
      dayText: endDate ? weekdayShort(endDate) : '',
      spanDays,
      disabled,
      tip,
    };
  }

  function endsTriggerInnerHTML(ends) {
    if (!ends.endDate) return '—';
    return `<span class="ends-date">${esc(ends.dateText)}</span><span class="ends-dow">${esc(ends.dayText)}</span>`;
  }

  function updateEndsCellDom(row, col, cell) {
    const endEl = document.querySelector(`.ends-cell[data-row-id="${cssEscape(row.id)}"][data-col-id="${cssEscape(col.id)}"]`);
    if (!endEl) return;
    const ends = endsState(row, cell);
    endEl.classList.toggle('has-end', !!ends.endDate);
    endEl.dataset.tip = ends.tip;
    const btn = endEl.querySelector('.ends-trigger');
    if (!btn) return;
    btn.innerHTML = endsTriggerInnerHTML(ends);
    const locked = ends.disabled || isReadOnly();
    btn.classList.toggle('is-locked', locked);
    btn.setAttribute('aria-disabled', locked ? 'true' : 'false');
    btn.classList.toggle('has-end', !!ends.endDate);
    btn.classList.toggle('is-empty', !ends.endDate);
    btn.setAttribute('aria-label', `${col.name} end date: ${ends.endDate ? ends.label : 'same day as start'}`);
  }

  function menuBtnHTML(rowId, colId, label) {
    return `<button type="button" class="menu-btn" data-action="cell-menu" data-pop-trigger data-row-id="${escAttr(rowId)}" data-col-id="${escAttr(colId)}" data-tip="ANCESTORS &amp; HISTORY&#10;${escAttr(label || 'Open event links')}" aria-label="Open ancestors and history for event ${escAttr(label || 'this task')}">${dotsIconSvg()}</button>`;
  }

  function renderEditor({ resetScroll = false, reveal = null } = {}) {
    hideTooltip();
    if (resetScroll || reveal === 'bottom') {
      closePopover({ runCancel: false });
    }
    const p = activeProject();
    const scroll = $('#editor-scroll');

    if (!p) {
      state.ui.selectedCell = null;
      clearRangeSelection();
      scroll.innerHTML = `<div class="empty-state"><h3>NO PROJECTS IN THIS BOOK.</h3><p>Add a project tab to start its editor. Each project gets its own task columns, dates and ancestor links.</p><button type="button" class="btn btn-solid" data-action="add-project"><span aria-hidden="true">+</span> NEW PROJECT TAB</button></div>`;
      renderEditorControls();
      syncEditorZoomUI();
      return;
    }

    scroll.innerHTML = editorSheetHTML(p);
    const sheet = scroll.querySelector('.editor-sheet');
    if (sheet) sheet.style.zoom = String(state.ui.editorZoom);

    if (resetScroll) {
      scroll.scrollTop = 0;
      scroll.scrollLeft = 0;
    } else if (reveal === 'right') {
      scroll.scrollLeft = scroll.scrollWidth;
    } else if (reveal === 'bottom') {
      scroll.scrollTop = scroll.scrollHeight;
    }
    renderEditorControls();
    syncEditorZoomUI();
  }

  function editorSheetHTML(project) {
    const conflicts = computeConflictMap(getBookState());
    const cols = project.columns;
    const template = editorGridTemplate(project);
    const located = state.ui.locatedWork;
    const ro = isReadOnly();
    const roAttr = ro ? ' disabled' : '';
    const sel = normalizedCellSelection(project);
    const range = normalizedRangeSelection(project);
    const inRangeAt = (ri, gc) => !!(range && ri >= range.r0 && ri <= range.r1 && gc >= range.c0 && gc <= range.c1);

    let html = `<div class="editor-sheet" role="grid" aria-label="${escAttr(project.name)} schedule editor" style="grid-template-columns:${template}">`;

    // Header row
    html += `<div class="e-head date-head" role="columnheader"><span class="head-title">DATE</span><button type="button" class="head-add" data-action="row-add" data-tip="ADD ROW&#10;Appends an empty row below all rows." aria-label="Add row at bottom"${roAttr}>${plusIconSvg()}</button><span class="col-resize-handle" data-resize-col="date" role="separator" aria-orientation="vertical" aria-label="Resize DATE column"></span></div>`;
    cols.forEach((col, idx) => {
      const hex = col.color || COLUMN_ORDER[idx % COLUMN_ORDER.length];
      const tip = `${auditTip('TASK COLUMN', col, true)}\n\nColumns are numbered automatically. Drag the right edge to resize.`;
      html += `<div class="e-head col-head" role="columnheader" data-col-id="${escAttr(col.id)}" data-tip="${escAttr(tip)}" style="--head-bg:${mixColor(hex, 0.24, '#15171b')};--col-strong:${hex};--col-swatch:${rgba(hex, 0.86)}">
        <div class="col-head-top">
          <span class="col-swatch" aria-hidden="true"></span>
          <span class="col-name" data-col-name data-col-id="${escAttr(col.id)}">${esc(col.name)}</span>
          <button type="button" class="item-menu-btn" data-action="col-menu-open" data-pop-trigger data-col-id="${escAttr(col.id)}" data-tip="TASK COLUMN MENU&#10;Change color, view history, delete column." aria-label="Task column menu for ${escAttr(col.name)}">${dotsIconSvg()}</button>
        </div>
        <span class="col-resize-handle" data-resize-col="${escAttr(col.id)}" role="separator" aria-orientation="vertical" aria-label="Resize column ${escAttr(col.name)}"></span>
      </div>`;
      html += `<div class="e-head ends-head" role="columnheader" data-tip="ENDS DATE&#10;End date for events in “${escAttr(col.name)}”. Defaults to the row's DATE (same day). Drag the right edge to resize all ENDS columns." style="--ends-bg:${mixColor(hex, 0.075, '#0f1115')};--col-strong:${hex}">
        <span class="head-title">ENDS</span>
        <span class="col-resize-handle" data-resize-col="ends" role="separator" aria-orientation="vertical" aria-label="Resize ENDS columns"></span>
      </div>`;
    });
    html += `<button type="button" class="e-head add-head" data-action="add-column" data-tip="ADD TASK COLUMN&#10;Appends an empty Task column (with its own ENDS column) and its own color." aria-label="Add task column"${roAttr}><span class="plus" aria-hidden="true">${plusIconSvg()}</span><span class="add-label">TASK</span></button>`;

    // Rows
    project.rows.forEach((row, ri) => {
      const hasDate = isValidDate(row.date);
      const rowTip = auditTip('DATE CELL', row, true);
      const dowInitial = hasDate ? weekdayShort(row.date) : '·';
      const dateText = hasDate ? fmtDateShort(row.date) : 'Pick date';
      const dateSelected = sel && sel.kind === 'date' && sel.rowId === row.id;
      const dateInRange = inRangeAt(ri, 0);
      html += `<div class="e-cell date-cell ${dateSelected ? 'is-selected' : ''} ${dateInRange ? 'is-range-selected' : ''}" role="gridcell" data-row-id="${escAttr(row.id)}" data-tip="${escAttr(rowTip)}">
        <button type="button" class="date-trigger ${hasDate ? '' : 'is-empty'}" data-date-trigger data-pop-trigger data-row-id="${escAttr(row.id)}" aria-label="Row ${ri + 1} date: ${hasDate ? escAttr(`${dateText} (${weekdayShort(row.date)})`) : 'not set'}. ${ro ? 'View only' : 'Press Enter or double-click to open the calendar'}"><span class="date-value">${esc(dateText)}</span><span class="date-dow" aria-hidden="true">${esc(dowInitial)}</span></button>
        <button type="button" class="row-del" data-action="row-delete" data-row-id="${escAttr(row.id)}" data-tip="DELETE ROW&#10;Removes this date and all task cells in the row." aria-label="Delete row ${ri + 1}"${roAttr}>×</button>
      </div>`;

      cols.forEach((col, ci) => {
        const cell = row.cells?.[col.id];
        const value = cell?.value || '';
        const trimmed = value.trim();
        const fullKey = `${project.id}:${row.id}:${col.id}`;
        const list = conflicts.get(fullKey) || [];
        const hex = col.color || COLUMN_ORDER[0];
        const hasTip = cell && (cell.updatedAt || cell.createdAt);
        const isLocated = located && located.projectId === project.id && located.rowId === row.id && located.colId === col.id;
        const isDone = cell?.done === true && !!trimmed;
        const workSelected = sel && sel.kind === 'work' && sel.rowId === row.id && sel.colId === col.id;
        const workInRange = inRangeAt(ri, 1 + 2 * ci);
        const label = `${col.name}, row ${ri + 1}: ${trimmed || 'empty'}${isDone ? ' — done' : ''}`;
        html += `<div class="e-cell work-cell ${trimmed ? 'has-value' : ''} ${isDone ? 'is-done' : ''} ${list.length ? 'has-conflict' : ''} ${isLocated ? 'is-located' : ''} ${workSelected ? 'is-selected' : ''} ${workInRange ? 'is-range-selected' : ''}" role="gridcell" data-row-id="${escAttr(row.id)}" data-col-id="${escAttr(col.id)}" ${hasTip ? `data-tip="${escAttr(taskCellTip(project, row.id, col.id, cell))}"` : ''} style="--cell-bg:${rgba(hex, trimmed ? 0.105 : 0.035)};--cell-color:${hex}">
          ${isDone ? doneFlagHTML() : ''}
          <input class="work-input" type="text" data-work-input data-row-id="${escAttr(row.id)}" data-col-id="${escAttr(col.id)}" value="${escAttr(value)}" maxlength="80" autocomplete="off" spellcheck="true" placeholder="" aria-label="${escAttr(label)}" readonly aria-readonly="${ro ? 'true' : 'false'}" tabindex="-1">
          <div class="cell-tools">${conflictBtnHTML(list, row.date)}${menuBtnHTML(row.id, col.id, `${col.name} · ${trimmed ? `“${truncate(trimmed, 34)}”` : 'empty'}`)}</div>
        </div>`;
        const ends = endsState(row, cell);
        const endsSelected = sel && sel.kind === 'ends' && sel.rowId === row.id && sel.colId === col.id;
        const endsInRange = inRangeAt(ri, 2 + 2 * ci);
        const endsLocked = ends.disabled || ro;
        html += `<div class="e-cell ends-cell ${ends.endDate ? 'has-end' : ''} ${endsSelected ? 'is-selected' : ''} ${endsInRange ? 'is-range-selected' : ''}" role="gridcell" data-row-id="${escAttr(row.id)}" data-col-id="${escAttr(col.id)}" data-tip="${escAttr(ends.tip)}">
          <button type="button" class="ends-trigger ${ends.endDate ? 'has-end' : 'is-empty'} ${endsLocked ? 'is-locked' : ''}" data-pop-trigger data-row-id="${escAttr(row.id)}" data-col-id="${escAttr(col.id)}" aria-disabled="${endsLocked ? 'true' : 'false'}" aria-label="${escAttr(`Row ${ri + 1} ${col.name} end date: ${ends.endDate ? ends.label : 'same day as start'}`)}">${endsTriggerInnerHTML(ends)}</button>
        </div>`;
      });
      html += `<button type="button" class="e-cell add-col-cell" data-action="row-add-below" data-row-id="${escAttr(row.id)}" data-tip="ADD ROW BELOW&#10;Inserts an empty row below row ${ri + 1}." tabindex="-1" aria-label="Add row below row ${ri + 1}"${roAttr}>${plusIconSvg()}</button>`;
    });

    html += '</div>';
    return html;
  }

  function refreshWorkCellBadges() {
    const p = activeProject();
    if (!p) return;
    const conflicts = computeConflictMap(getBookState());
    for (const cellEl of $$('#editor-scroll .work-cell')) {
      const rowId = cellEl.dataset.rowId;
      const colId = cellEl.dataset.colId;
      const row = getRow(p, rowId);
      const col = getColumn(p, colId);
      if (!row || !col) continue;
      const cell = row.cells?.[col.id];
      const value = (cell?.value || '').trim();
      const list = conflicts.get(`${p.id}:${rowId}:${colId}`) || [];
      cellEl.classList.toggle('has-value', !!value);
      cellEl.classList.toggle('has-conflict', list.length > 0);
      syncWorkCellDoneDom(cellEl, cell);
      const tools = cellEl.querySelector('.cell-tools');
      if (tools) {
        tools.innerHTML = conflictBtnHTML(list, row.date) + menuBtnHTML(rowId, colId, `${col.name} · ${value ? `“${truncate(value, 34)}”` : 'empty'}`);
      }
      if (cell && (cell.updatedAt || cell.createdAt)) cellEl.dataset.tip = taskCellTip(p, rowId, colId, cell);
      else delete cellEl.dataset.tip;
      updateEndsCellDom(row, col, cell);
    }
  }

  function cleanupCellLinks(project, row, col, cell, user, at) {
    const ownerKey = workKey(row.id, col.id);
    const ownerLabel = workLabelForKey(project, ownerKey);
    for (const pr of cell.predecessors || []) {
      const label = workLabelForKey(project, pr.key);
      pushHistory(cell, 'predecessor-removed', `Ancestor removed · ${label}`, user, at);
    }
    cell.predecessors = [];
    for (const r of project.rows) {
      for (const c of project.columns) {
        if (r.id === row.id && c.id === col.id) continue;
        const other = r.cells?.[c.id];
        if (!other || !Array.isArray(other.predecessors) || !other.predecessors.length) continue;
        const idx = other.predecessors.findIndex((pr) => pr.key === ownerKey);
        if (idx === -1) continue;
        other.predecessors.splice(idx, 1);
        ensureCreated(other, user, at);
        pushHistory(other, 'predecessor-removed', `Ancestor removed · ${ownerLabel}`, user, at);
        touchAudit(other, user, at);
        updateWorkCellAuditDom(r.id, c.id, other);
      }
    }
  }

  function handleWorkInput(e) {
    if (isReadOnly()) return;
    const input = e.target.closest?.('[data-work-input]');
    if (!input) return;
    const p = activeProject();
    if (!p) return;
    const row = getRow(p, input.dataset.rowId);
    const col = getColumn(p, input.dataset.colId);
    if (!row || !col) return;
    const newVal = input.value;
    let cell = row.cells?.[col.id];
    const oldVal = cell?.value || '';
    const wasNamed = oldVal.trim().length > 0;
    const isNamed = newVal.trim().length > 0;
    if (!cell && !isNamed) return; // ignore stray whitespace in an untouched empty cell
    if (activeEditUndo && activeEditUndo.input === input) activeEditUndo.changed = true;

    const at = nowIso();
    const user = state.user;
    if (!cell) cell = ensureCell(row, col.id);

    if (wasNamed && !isNamed) {
      cleanupCellLinks(p, row, col, cell, user, at);
      cell.endDate = '';
      cell.done = false;
      cell.doneAt = '';
      cell.doneBy = '';
      cell.doneByUsername = '';
    }
    if (!wasNamed && isNamed) {
      ensureCreated(cell, user, at);
    }
    cell.value = newVal;
    touchAudit(cell, user, at);

    refreshWorkCellBadges();
    refreshEditorNote();
    queueGanttChartRender();
    markDirty();
  }

  // Logs one event-history entry when an edit is committed (blur/change), not on every keystroke.
  function commitWorkInputEdit(input) {
    if (isReadOnly()) return;
    const editUndo = activeEditUndo && activeEditUndo.input === input ? activeEditUndo : null;
    if (editUndo) activeEditUndo = null;
    const p = activeProject();
    if (!p) return;
    const row = getRow(p, input.dataset.rowId);
    const col = getColumn(p, input.dataset.colId);
    if (!row || !col) return;
    const cell = row.cells?.[col.id];
    const oldVal = String(input.dataset.origValue ?? '').trim();
    input.dataset.origValue = input.value;
    if (!cell) return;
    const newVal = String(cell.value || '').trim();
    if (oldVal === newVal) return;
    if (editUndo && editUndo.changed) pushUndo('cell edit', editUndo.state);
    const at = nowIso();
    const u = state.user;
    let action;
    let detail;
    if (!oldVal) {
      action = 'created';
      detail = `Event “${truncate(newVal, 48)}” created.`;
    } else if (!newVal) {
      action = 'cleared';
      detail = `Event cleared (was “${truncate(oldVal, 48)}”).`;
    } else {
      action = 'renamed';
      detail = `Renamed from “${truncate(oldVal, 40)}” to “${truncate(newVal, 40)}”.`;
    }
    pushHistory(cell, action, detail, u, at);
    touchAudit(cell, u, at);
    updateWorkCellAuditDom(row.id, col.id, cell);
    markDirty();
  }

  function projectDateRange(project) {
    if (!project) return null;
    let start = null;
    let end = null;
    for (const row of project.rows || []) {
      if (!isValidDate(row.date)) continue;
      for (const col of project.columns || []) {
        const cell = row.cells?.[col.id];
        if (!cell || !cell.value || !cell.value.trim()) continue;
        const cellEnd = eventEndDate(row.date, cell) || row.date;
        if (!start || row.date < start) start = row.date;
        if (!end || cellEnd > end) end = cellEnd;
      }
    }
    return start ? { start, end } : null;
  }

  function projectRangeInnerHTML(project) {
    const range = projectDateRange(project);
    if (!range) return 'NO SCHEDULED DATES';
    return `STARTS <b>${esc(fmtDateShort(range.start))}</b> · ENDS <b>${esc(fmtDateShort(range.end))}</b>`;
  }

  function refreshEditorNote() {
    const p = activeProject();
    const note = editorNoteText(p);
    $$('[data-editor-note]').forEach((el) => {
      el.textContent = note;
    });
    const rangeHTML = projectRangeInnerHTML(p);
    $$('[data-editor-range]').forEach((el) => {
      el.innerHTML = rangeHTML;
    });
  }

  function queueGanttChartRender() {
    if (ganttRaf) return;
    ganttRaf = requestAnimationFrame(() => {
      ganttRaf = null;
      if (state.screen === 'app' && state.activeBook) {
        renderGanttChart({ preserveScroll: true });
      }
    });
  }

  // ± zoom buttons jump to the next/previous multiple of 10% (84 → 90 with +, 84 → 80 with −).
  function stepZoomPercent(currentPct, direction, min, max) {
    const base = Number(currentPct) || 0;
    const next = direction > 0
      ? (Math.floor(base / 10 + 1e-9) + 1) * 10
      : (Math.ceil(base / 10 - 1e-9) - 1) * 10;
    return clamp(next, min, max);
  }

  function zoomEditorByStep(direction) {
    const currentPct = (state.ui.editorZoom || 1) * 100;
    const nextPct = stepZoomPercent(currentPct, direction, EDITOR_ZOOM_MIN * 100, EDITOR_ZOOM_MAX * 100);
    setEditorZoom(nextPct / 100, { preserveCenter: true });
  }

  function editorZoomControlsHTML() {
    const pct = Math.round(state.ui.editorZoom * 100);
    return `<div class="zoom-controls editor-zoom-controls">
      <span class="status-caption">ZOOM</span>
      <button type="button" class="zoom-readout zoom-edit-btn" data-zoom-readout="editor" data-zoom-edit="editor" aria-label="Editor zoom ${pct}%. Click to type a custom percentage.">${pct}%</button>
      <button type="button" class="z-btn" data-action="editor-zoom-out" aria-label="Zoom editor out">−</button>
      <input type="range" class="zoom-slider" data-zoom-slider="editor" min="10" max="250" step="1" value="${clamp(pct, 10, 250)}" aria-label="Editor zoom percentage">
      <button type="button" class="z-btn" data-action="editor-zoom-in" aria-label="Zoom editor in">+</button>
      <button type="button" class="zoom-fit" data-action="editor-full-length" data-tip="FULL LENGTH&#10;Scales the editor so every row fits inside its panel.">FULL LENGTH</button>
      <button type="button" class="zoom-fit" data-action="editor-full-width" data-tip="FULL WIDTH&#10;Scales the editor so every column fits across its panel.">FULL WIDTH</button>
      <button type="button" class="zoom-reset ${pct === 100 ? 'is-active' : ''}" data-action="editor-zoom-100" data-tip="RESET ZOOM TO 100%">100%</button>
    </div>`;
  }

  function renderEditorControls() {
    const p = activeProject();
    const note = editorNoteText(p);
    const rangeHTML = projectRangeInnerHTML(p);
    const controls = editorZoomControlsHTML();

    // The Gantt / Map view switch lives inside the editor's status bar, between the
    // project stats and the zoom controls (and inside both mobile control sheets on
    // small screens, where the status bar is hidden).
    $('#editor-status').innerHTML = `<div class="status-left">
        <span class="project-range" data-editor-range>${rangeHTML}</span>
        <span class="status-note" data-editor-note>${esc(note)}</span>
      </div>${bottomTabsHTML()}${controls}`;

    $('#editor-sheet').innerHTML = `<div class="sheet-head"><span>EDITOR CONTROLS</span><button type="button" class="sheet-close" data-action="close-mobile-sheet" aria-label="Close editor controls">×</button></div>
      ${bottomTabsHTML({ mobile: true })}
      <div class="status-left">
        <div class="sheet-row"><span class="project-range" data-editor-range>${rangeHTML}</span></div>
        <div class="status-note" data-editor-note>${esc(note)}</div>
      </div>${controls}`;
  }

  function syncEditorZoomUI() {
    const pct = Math.round(state.ui.editorZoom * 100);
    $$('[data-zoom-readout="editor"]').forEach((el) => {
      el.textContent = `${pct}%`;
      el.setAttribute('aria-label', `Editor zoom ${pct}%. Click to type a custom percentage.`);
    });
    $$('[data-zoom-slider="editor"]').forEach((el) => {
      el.value = String(clamp(pct, Number(el.min), Number(el.max)));
    });
    $$('[data-action="editor-zoom-100"]').forEach((el) => {
      el.classList.toggle('is-active', pct === 100);
    });
  }

  function setEditorZoom(zoom, { preserveCenter = true, resetScroll = false } = {}) {
    const scroll = $('#editor-scroll');
    const sheet = scroll?.querySelector('.editor-sheet');
    if (!scroll || !sheet) return;
    let rx = 0;
    let ry = 0;
    if (preserveCenter && !resetScroll) {
      rx = (scroll.scrollLeft + scroll.clientWidth / 2) / Math.max(1, scroll.scrollWidth);
      ry = (scroll.scrollTop + scroll.clientHeight / 2) / Math.max(1, scroll.scrollHeight);
    }
    state.ui.editorZoom = clamp(zoom, EDITOR_ZOOM_MIN, EDITOR_ZOOM_MAX);
    sheet.style.zoom = String(state.ui.editorZoom);
    if (resetScroll) {
      scroll.scrollLeft = 0;
      scroll.scrollTop = 0;
    } else if (preserveCenter) {
      scroll.scrollLeft = Math.max(0, rx * scroll.scrollWidth - scroll.clientWidth / 2);
      scroll.scrollTop = Math.max(0, ry * scroll.scrollHeight - scroll.clientHeight / 2);
    }
    syncEditorZoomUI();
  }

  function resetEditorZoom() {
    setEditorZoom(1, { preserveCenter: true });
  }

  function fitEditorHeight() {
    const scroll = $('#editor-scroll');
    const sheet = scroll?.querySelector('.editor-sheet');
    if (!scroll || !sheet) return;
    const previous = sheet.style.zoom || String(state.ui.editorZoom);
    sheet.style.zoom = '1';
    const naturalHeight = sheet.scrollHeight;
    sheet.style.zoom = previous;
    if (!naturalHeight || !scroll.clientHeight) return;

    const applyFit = () => {
      const available = Math.max(40, scroll.clientHeight - 1);
      const zoom = clamp(Math.floor((available / naturalHeight) * 10000) / 10000, EDITOR_ZOOM_MIN, EDITOR_ZOOM_MAX);
      setEditorZoom(zoom, { resetScroll: true });
    };
    applyFit();
    // A horizontal scrollbar may appear after fitting; account for the reduced height once.
    if (scroll.scrollHeight > scroll.clientHeight + 1) applyFit();
    scroll.scrollLeft = 0;
    scroll.scrollTop = 0;
  }

  function fitEditorWidth() {
    const scroll = $('#editor-scroll');
    const sheet = scroll?.querySelector('.editor-sheet');
    if (!scroll || !sheet) return;
    const previous = sheet.style.zoom || String(state.ui.editorZoom);
    sheet.style.zoom = '1';
    const naturalWidth = sheet.scrollWidth;
    sheet.style.zoom = previous;
    if (!naturalWidth || !scroll.clientWidth) return;

    const applyFit = () => {
      const available = Math.max(40, scroll.clientWidth - 1);
      const zoom = clamp(Math.floor((available / naturalWidth) * 10000) / 10000, EDITOR_ZOOM_MIN, EDITOR_ZOOM_MAX);
      setEditorZoom(zoom, { resetScroll: true });
    };
    applyFit();
    // If the fit makes every row visible, the vertical scrollbar can disappear and free more width.
    if (scroll.scrollWidth > scroll.clientWidth + 1 && state.ui.editorZoom < EDITOR_ZOOM_MAX) applyFit();
    scroll.scrollLeft = 0;
    scroll.scrollTop = 0;
  }

  function addColumn() {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    if (!p) {
      showToast('Create a project tab first.');
      return;
    }
    closePopover();
    const before = cloneBookState();
    const used = p.columns.map((c) => c.color);
    const hex = nextUnusedColor(used, COLUMN_ORDER);
    const col = createColumn(`TASK ${p.columns.length + 1}`, hex);
    p.columns.push(col);
    renumberProjectColumns(p);
    pushUndo('add column', before);
    renderEditor({ reveal: 'right' });
    renderGantt({ preserveScroll: true });
    markDirty();
  }

  function insertEmptyRowAndFocus(afterRowId = '') {
    if (!ensureCanEdit()) return null;
    const p = activeProject();
    if (!p) {
      showToast('Create a project tab first.');
      return null;
    }
    closePopover();
    const newRow = addEmptyRow(p, afterRowId, { selectKind: 'date' });
    if (!newRow) return null;
    const trigger = cellElForRef({ kind: 'date', rowId: newRow.id })?.querySelector('[data-date-trigger]');
    if (trigger) trigger.focus({ preventScroll: true });
    return newRow;
  }

  // forceEnd=false: below the selected row (Alt+N); forceEnd=true: always below all rows (DATE +).
  function addRow(forceEnd = false) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    if (!p) {
      showToast('Create a project tab first.');
      return;
    }
    const sel = forceEnd ? null : normalizedCellSelection(p);
    insertEmptyRowAndFocus(sel ? sel.rowId : '');
  }

  function addRowBelowRow(rowId) {
    insertEmptyRowAndFocus(rowId || '');
  }

  function purgeIncomingReferences(project, keysSet, { skipRowId = null, skipColId = null } = {}) {
    if (!keysSet.size) return;
    const user = state.user;
    const at = nowIso();
    const labels = new Map();
    for (const k of keysSet) labels.set(k, workLabelForKey(project, k));
    for (const r of project.rows) {
      if (skipRowId && r.id === skipRowId) continue;
      for (const c of project.columns) {
        if (skipColId && c.id === skipColId) continue;
        const cell = r.cells?.[c.id];
        if (!cell || !Array.isArray(cell.predecessors) || !cell.predecessors.length) continue;
        let changed = false;
        const kept = [];
        for (const pr of cell.predecessors) {
          if (keysSet.has(pr.key)) {
            changed = true;
            const label = labels.get(pr.key) || 'Removed event';
            pushHistory(cell, 'predecessor-removed', `Ancestor removed · ${label}`, user, at);
          } else {
            kept.push(pr);
          }
        }
        if (changed) {
          cell.predecessors = kept;
          ensureCreated(cell, user, at);
          touchAudit(cell, user, at);
        }
      }
    }
  }

  function deleteRowById(rowId) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    if (!p) return;
    const idx = p.rows.findIndex((r) => r.id === rowId);
    if (idx === -1) return;
    if (p.rows.length <= 1) {
      showToast('A project needs at least one row.');
      return;
    }
    const before = cloneBookState();
    const row = p.rows[idx];
    const keys = new Set(p.columns.map((c) => workKey(row.id, c.id)));
    purgeIncomingReferences(p, keys, { skipRowId: rowId });
    p.rows.splice(idx, 1);
    pushUndo('delete row', before);
    if (state.ui.locatedWork && state.ui.locatedWork.rowId === rowId) state.ui.locatedWork = null;
    closePopover({ runCancel: false });
    hideTooltip();
    renderEditor();
    renderGantt({ preserveScroll: true });
    markDirty();
    showToast(indexedToast('Row', idx + 1, 'deleted'));
  }

  function indexedToast(kind, number, verb) {
    return `${kind} ${number} ${verb}.`;
  }

  function deleteColumnById(colId) {
    if (!ensureCanEdit()) return;
    const p = activeProject();
    if (!p) return;
    const idx = p.columns.findIndex((c) => c.id === colId);
    if (idx === -1) return;
    if (p.columns.length <= 1) {
      showToast('Keep at least one task column.');
      return;
    }
    const before = cloneBookState();
    const col = p.columns[idx];
    const keys = new Set(p.rows.map((r) => workKey(r.id, colId)));
    purgeIncomingReferences(p, keys, { skipColId: colId });
    for (const r of p.rows) {
      if (r.cells) delete r.cells[colId];
    }
    p.columns.splice(idx, 1);
    renumberProjectColumns(p);
    pushUndo('delete column', before);
    if (state.ui.locatedWork && state.ui.locatedWork.colId === colId) state.ui.locatedWork = null;
    closePopover({ runCancel: false });
    hideTooltip();
    renderEditor();
    renderGantt({ preserveScroll: true });
    markDirty();
    showToast(`Column “${truncate(col.name, 24)}” deleted.`);
  }

  function requestDeleteRow(rowId) {
    const p = activeProject();
    const row = getRow(p, rowId);
    if (!row) return;
    const idx = p.rows.findIndex((r) => r.id === rowId);
    if (p.rows.length <= 1) {
      showToast('A project needs at least one row.');
      return;
    }
    if (!rowHasWorks(p, row)) {
      deleteRowById(rowId);
      return;
    }
    closePopover();
    const works = countRowWorks(row);
    openConfirmModal({
      barLabel: 'CONFIRM / DELETE ROW',
      kicker: 'ROW REMOVAL',
      titleHtml: `Delete row ${idx + 1}${isValidDate(row.date) ? ` <span class="danger-word">(${esc(fmtDateShort(row.date))})</span>` : ''}?`,
      copyHtml: `The date and <strong>${works} named task${works === 1 ? '' : 's'}</strong> in this row will be deleted. Events that use this row as an ancestor lose that link, and it is recorded in their event histories.`,
      stats: [{ value: works, label: 'TASKS' }, { value: '1', label: 'ROW' }],
      confirmLabel: 'DELETE ROW',
      confirmAction: 'confirm-delete-row',
      data: { 'row-id': rowId },
    });
  }

  function requestDeleteColumn(colId) {
    const p = activeProject();
    const col = getColumn(p, colId);
    if (!col) return;
    if (p.columns.length <= 1) {
      showToast('Keep at least one task column.');
      return;
    }
    const works = p.rows.filter((r) => hasWork(r, colId)).length;
    if (!works) {
      deleteColumnById(colId);
      return;
    }
    closePopover();
    openConfirmModal({
      barLabel: 'CONFIRM / DELETE COLUMN',
      kicker: 'COLUMN REMOVAL',
      titleHtml: `Delete column <span class="danger-word">“${esc(col.name)}”</span>?`,
      copyHtml: `Its <strong>${works} task${works === 1 ? '' : 's'}</strong> across the project will be deleted. Events that use this column as an ancestor lose that link, and it is recorded in their event histories.`,
      stats: [{ value: works, label: 'TASKS' }, { value: '1', label: 'COLUMN' }],
      confirmLabel: 'DELETE COLUMN',
      confirmAction: 'confirm-delete-column',
      data: { 'col-id': colId },
    });
  }

  /* ======================================================================
     GANTT CHART
     ====================================================================== */

  function effectiveGanttAxisWidth() {
    const fallback = window.matchMedia('(max-width: 760px)').matches ? GANTT_AXIS_W_MOBILE : GANTT_AXIS_W;
    const stored = Number(state.ui.ganttAxisW);
    return clamp(Number.isFinite(stored) && stored > 0 ? stored : fallback, 150, 420);
  }

  function saveGanttRowHeights() {
    const book = getBook();
    if (!book) return;
    try {
      localStorage.setItem(`spt.ganttRows.${book.id}`, JSON.stringify(state.ui.ganttRowHeights || {}));
    } catch {
      /* ignore */
    }
  }

  // New task cells have no saved lane height yet: inherit the typical height of the
  // current chart lanes (instead of always resetting to 30px, which made new rows taller
  // after FULL LENGTH had scaled the existing rows down).
  function defaultGanttLaneHeight(rows = null) {
    const stored = state.ui.ganttRowHeights || {};
    const heights = [];
    if (Array.isArray(rows)) {
      for (const w of rows) {
        const raw = stored[w.fullKey];
        const n = raw == null || raw === '' ? GANTT_BASE_ROW_H : Number(raw);
        heights.push(clamp(Number.isFinite(n) && n > 0 ? n : GANTT_BASE_ROW_H, GANTT_ROW_MIN_H, GANTT_ROW_MAX_H));
      }
    } else {
      for (const raw of Object.values(stored)) {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) heights.push(clamp(n, GANTT_ROW_MIN_H, GANTT_ROW_MAX_H));
      }
    }
    if (!heights.length) return GANTT_BASE_ROW_H;
    heights.sort((a, b) => a - b);
    return Math.round(heights[Math.floor((heights.length - 1) / 2)]);
  }

  /* ---- Map view (ancestor chains) ---- */

  function buildMapModel() {
    const allProjects = getProjects();
    const included = effectiveGanttProjects();
    if (!included.length) {
      return { empty: true, reason: allProjects.length ? 'no-selection' : 'no-projects', rows: [] };
    }
    const events = [];
    const byId = new Map();
    included.forEach((project, pIndex) => {
      const projectHex = safeHex(project.color, TAB_ORDER[pIndex % TAB_ORDER.length], true);
      project.rows.forEach((row, rowIndex) => {
        project.columns.forEach((col, colIndex) => {
          const cell = row.cells?.[col.id];
          const value = (cell?.value || '').trim();
          if (!value) return;
          const comp = `${project.id}|${workKey(row.id, col.id)}`;
          const date = isValidDate(row.date) ? row.date : '';
          const ev = {
            comp,
            project,
            projectId: project.id,
            projectName: project.name,
            projectColor: projectHex,
            row,
            rowId: row.id,
            rowIndex,
            col,
            colId: col.id,
            colIndex,
            colName: col.name,
            colColor: safeHex(col.color, COLUMN_ORDER[colIndex % COLUMN_ORDER.length], true),
            value,
            date,
            endDate: date ? eventEndDate(date, cell) : '',
            done: cell?.done === true,
            cell,
            order: events.length,
          };
          events.push(ev);
          byId.set(comp, ev);
        });
      });
    });
    if (!events.length) return { empty: true, reason: 'no-events', rows: [] };

    const ancestors = new Map(events.map((e) => [e.comp, []]));
    const children = new Map(events.map((e) => [e.comp, []]));
    for (const ev of events) {
      const seen = new Set();
      for (const pr of ev.cell?.predecessors || []) {
        const ancComp = `${ev.projectId}|${pr.key}`;
        if (ancComp === ev.comp || seen.has(ancComp) || !byId.has(ancComp)) continue;
        seen.add(ancComp);
        ancestors.get(ev.comp).push(ancComp);
        children.get(ancComp).push(ev.comp);
      }
    }
    const cmp = (aId, bId) => {
      const a = byId.get(aId);
      const b = byId.get(bId);
      const ad = a.date || '9999-99-99';
      const bd = b.date || '9999-99-99';
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.order - b.order;
    };
    for (const list of children.values()) list.sort(cmp);
    const roots = events
      .filter((e) => ancestors.get(e.comp).length === 0)
      .map((e) => e.comp);
    // Every root starts a row. Every TASK 1 column event also gets its own row even
    // when it has ancestors: it still appears after its ancestor in the ancestor's
    // row, and additionally starts its own row followed by its followers.
    const rowStartSet = new Set(roots);
    for (const ev of events) {
      if (ev.colIndex === 0) rowStartSet.add(ev.comp);
    }
    const rowStarts = [...rowStartSet].sort(cmp);
    const rows = [];
    const covered = new Set();
    // Guard against pathological diamond graphs: every shared branch is repeated
    // once per parent route, so cap the total number of rendered bars.
    let barBudget = 6000;
    const buildRow = (rootComp) => {
      const bars = [];
      const walk = (comp, path) => {
        if (barBudget <= 0 || path.has(comp)) return; // cycle + size guard
        const ev = byId.get(comp);
        if (!ev) return;
        path.add(comp);
        covered.add(comp);
        bars.push(comp);
        barBudget -= 1;
        for (const kid of children.get(comp) || []) walk(kid, path);
        path.delete(comp);
      };
      walk(rootComp, new Set());
      return { root: rootComp, bars };
    };
    // Each row start leads its followers horizontally; an event with multiple
    // ancestors appears once after each ancestor branch.
    for (const startComp of rowStarts) rows.push(buildRow(startComp));
    // Legacy cycles (no root) and events past the size guard still stay visible.
    for (const comp of events.map((e) => e.comp).sort(cmp)) {
      if (covered.has(comp)) continue;
      if (barBudget > 0) {
        const row = buildRow(comp);
        if (row.bars.length) rows.push(row);
      } else {
        covered.add(comp);
        rows.push({ root: comp, bars: [comp] });
      }
    }
    return { empty: false, rows, events, byId, single: included.length === 1, projectCount: included.length };
  }

  function mapEmptyHTML(model) {
    if (model.reason === 'no-projects') {
      return `<div class="gantt-empty"><h3>NO PROJECTS YET.</h3><p>Use the + beside the project tabs to add a project tab. Ancestor chains appear here automatically.</p></div>`;
    }
    if (model.reason === 'no-selection') {
      return `<div class="gantt-empty"><h3>NO PROJECTS SELECTED.</h3><p>Open the + in the view controls below and add one or more projects to this map.</p></div>`;
    }
    return `<div class="gantt-empty"><h3>NO EVENTS TO MAP.</h3><p>Add named tasks in the editor. Events with no ancestors start a row, and their dependents follow horizontally.</p></div>`;
  }

  function mapDateLabel(ev) {
    if (!ev.date) return 'NO DATE';
    if (ev.endDate && ev.endDate !== ev.date) return `${fmtDateShort(ev.date)} → ${fmtDateShort(ev.endDate)}`;
    return fmtDateShort(ev.date);
  }

  function mapInnerHTML(model) {
    const located = state.ui.locatedWork;
    const scale = clamp(Number(state.ui.mapScale) || 1, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
    state.ui.mapScale = scale;
    const barHTML = (comp) => {
      const ev = model.byId.get(comp);
      if (!ev) return '';
      const hex = model.single ? ev.colColor : ev.projectColor;
      const selected = located && located.projectId === ev.projectId && located.rowId === ev.rowId && located.colId === ev.colId;
      const dateLabel = mapDateLabel(ev);
      const tip = `ANCESTOR MAP · ${ev.projectName} / ${ev.colName}\n“${truncate(ev.value, 56)}”\n${dateLabel}${ev.done ? ' · ✓ DONE' : ''}\nClick to locate in the editor.`;
      return `<button type="button" class="map-bar ${selected ? 'is-selected' : ''} ${ev.done ? 'is-done' : ''} ${ev.date ? '' : 'is-undated'}" data-action="gantt-locate" data-project-id="${escAttr(ev.projectId)}" data-row-id="${escAttr(ev.rowId)}" data-col-id="${escAttr(ev.colId)}" style="--bar-color:${rgba(hex, 0.74)};--bar-strong:${hex}" data-tip="${escAttr(tip)}" aria-label="Locate ${escAttr(ev.value)} in the editor · ${escAttr(dateLabel)}${ev.done ? ' — done' : ''}"><span class="map-bar-label">${esc(ev.value)}</span><span class="map-bar-date">${esc(dateLabel)}</span></button>`;
    };
    const rowsHTML = model.rows
      .map((row, idx) => `<div class="map-row" data-map-row="${idx + 1}">${row.bars.map(barHTML).join('')}</div>`)
      .join('');
    return `<div class="map-inner" style="zoom:${scale}" aria-label="Ancestor map">
      <div class="map-rows">${rowsHTML}</div>
    </div>`;
  }

  function mapZoomControlsHTML() {
    const pct = Math.round(clamp(Number(state.ui.mapScale) || 1, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX) * 100);
    return `<div class="zoom-controls">
      <span class="status-caption">ZOOM</span>
      <button type="button" class="zoom-readout zoom-edit-btn" data-zoom-readout="map" data-zoom-edit="map" aria-label="Map zoom ${pct}%. Click to type a custom percentage.">${pct}%</button>
      <button type="button" class="z-btn" data-action="map-zoom-out" aria-label="Zoom map out">−</button>
      <input type="range" class="zoom-slider" data-zoom-slider="map" min="1" max="300" step="1" value="${clamp(pct, 1, 300)}" aria-label="Map zoom percentage">
      <button type="button" class="z-btn" data-action="map-zoom-in" aria-label="Zoom map in">+</button>
      <button type="button" class="zoom-fit" data-action="map-full-length" data-tip="FULL LENGTH&#10;Scales the map so every row fits inside the panel height.">FULL LENGTH</button>
      <button type="button" class="zoom-fit" data-action="map-full-width" data-tip="FULL WIDTH&#10;Scales the map so the widest row fits across the panel width.">FULL WIDTH</button>
      <button type="button" class="zoom-reset ${pct === 100 ? 'is-active' : ''}" data-action="map-zoom-100" data-tip="RESET ZOOM TO 100%">100%</button>
    </div>`;
  }

  function renderGanttMap({ preserveScroll = true, centerZoom = false } = {}) {
    const el = $('#gantt-scroll');
    if (!el) return;
    const old = {
      sl: el.scrollLeft,
      st: el.scrollTop,
      sw: el.scrollWidth,
      sh: el.scrollHeight,
      cw: el.clientWidth,
      ch: el.clientHeight,
    };
    hideTooltip();
    const model = buildMapModel();
    el.innerHTML = model.empty ? mapEmptyHTML(model) : mapInnerHTML(model);
    const nw = el.scrollWidth;
    const nh = el.scrollHeight;
    if (!preserveScroll) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    } else {
      if (centerZoom && old.sw > 0 && nw !== old.sw) {
        el.scrollLeft = Math.max(0, (old.sl + old.cw / 2) / old.sw * nw - el.clientWidth / 2);
      } else {
        el.scrollLeft = Math.min(old.sl, Math.max(0, nw - el.clientWidth));
      }
      if (centerZoom && old.sh > 0 && nh !== old.sh) {
        el.scrollTop = Math.max(0, (old.st + old.ch / 2) / old.sh * nh - el.clientHeight / 2);
      } else {
        el.scrollTop = Math.min(old.st, Math.max(0, nh - el.clientHeight));
      }
    }
    syncGanttUI();
  }

  function setMapManualScale(scale, { centerZoom = true } = {}) {
    state.ui.mapScale = clamp(scale, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
    renderGanttMap({ preserveScroll: true, centerZoom });
  }

  function zoomMapByStep(direction) {
    const currentPct = clamp(Number(state.ui.mapScale) || 1, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX) * 100;
    const nextPct = stepZoomPercent(currentPct, direction, GANTT_ZOOM_MIN * 100, GANTT_ZOOM_MAX * 100);
    setMapManualScale(nextPct / 100, { centerZoom: true });
  }

  function resetMapZoom() {
    setMapManualScale(1, { centerZoom: true });
  }

  function measureMapNaturalSize() {
    const el = $('#gantt-scroll');
    const inner = el?.querySelector('.map-inner');
    if (!el || !inner) return null;
    const prevZoom = inner.style.zoom;
    const prevWidth = inner.style.width;
    inner.style.zoom = '1';
    inner.style.width = 'max-content';
    const rect = inner.getBoundingClientRect();
    const size = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    inner.style.width = prevWidth;
    inner.style.zoom = prevZoom;
    return size;
  }

  function fitMapWidth() {
    const el = $('#gantt-scroll');
    if (!el) return;
    const natural = measureMapNaturalSize();
    if (!natural) return;
    let scale = clamp(
      Math.floor(((Math.max(60, el.clientWidth - 2)) / natural.width) * 10000) / 10000,
      GANTT_ZOOM_MIN,
      GANTT_ZOOM_MAX
    );
    // CSS zoom rounds each box to device pixels, so with many bars the rendered row can
    // be slightly wider than the natural measurement. Step down and refit until it fits.
    for (let pass = 0; pass < 12; pass += 1) {
      state.ui.mapScale = scale;
      renderGanttMap({ preserveScroll: true });
      const sw = el.scrollWidth;
      const cw = el.clientWidth;
      if (sw <= cw) break;
      const next = clamp(scale * (cw / Math.max(1, sw)) * 0.995, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
      if (next >= scale - 0.00001) break;
      scale = next;
    }
    el.scrollLeft = 0;
    syncGanttUI();
  }

  function fitMapHeight() {
    const el = $('#gantt-scroll');
    if (!el) return;
    const natural = measureMapNaturalSize();
    if (!natural) return;
    let scale = clamp(
      Math.floor(((Math.max(60, el.clientHeight - 2)) / natural.height) * 10000) / 10000,
      GANTT_ZOOM_MIN,
      GANTT_ZOOM_MAX
    );
    for (let pass = 0; pass < 12; pass += 1) {
      state.ui.mapScale = scale;
      renderGanttMap({ preserveScroll: true });
      const sh = el.scrollHeight;
      const ch = el.clientHeight;
      if (sh <= ch) break;
      const next = clamp(scale * (ch / Math.max(1, sh)) * 0.995, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
      if (next >= scale - 0.00001) break;
      scale = next;
    }
    el.scrollTop = 0;
    syncGanttUI();
  }

  function syncMapBarHighlight(projectId, rowId, colId) {
    for (const b of $$('#gantt-scroll .map-bar.is-selected')) b.classList.remove('is-selected');
    if (!projectId) return;
    const bars = $$(
      `#gantt-scroll .map-bar[data-project-id="${cssEscape(projectId)}"][data-row-id="${cssEscape(rowId)}"][data-col-id="${cssEscape(colId)}"]`
    );
    for (const b of bars) b.classList.add('is-selected');
  }

  function bottomTabsHTML({ mobile = false } = {}) {
    const view = state.ui.bottomView === 'map' ? 'map' : 'gantt';
    const tab = (key, label) => {
      const on = view === key;
      return `<button type="button" class="bottom-tab ${on ? 'is-active' : ''}" data-action="bottom-view" data-view="${key}" role="tab" aria-selected="${on}">${label}</button>`;
    };
    return `<div${mobile ? '' : ' id="bottom-tabs"'} class="bottom-tabs${mobile ? ' mobile-view-tabs' : ''}" role="tablist" aria-label="Bottom panel view">${tab('gantt', 'GANTT')}${tab('map', 'MAP')}</div>`;
  }

  function applyBottomViewUi() {
    const view = state.ui.bottomView === 'map' ? 'map' : 'gantt';
    const panel = $('#gantt-panel');
    if (panel) panel.classList.toggle('is-map-view', view === 'map');
    $$('.bottom-tabs .bottom-tab').forEach((btn) => {
      const on = (btn.dataset.view || 'gantt') === view;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }

  function setBottomView(view) {
    const next = view === 'map' ? 'map' : 'gantt';
    if (state.ui.bottomView === next) return;
    state.ui.bottomView = next;
    closePopover({ runCancel: false });
    closeTabMenu();
    closeMobileSheets();
    hideTooltip();
    applyBottomViewUi();
    renderGantt({ preserveScroll: false });
  }

  function buildGanttModel() {
    const projects = getProjects();
    const included = effectiveGanttProjects();
    const conflicts = computeConflictMap(getBookState());
    const rows = [];
    let undated = 0;

    included.forEach((p, pi) => {
      const projectHex = safeHex(p.color, TAB_ORDER[pi % TAB_ORDER.length], true);
      // Index every named event in this project so bars can list their close relations.
      const index = new Map();
      for (const row of p.rows) {
        for (const col of p.columns) {
          const cell = row.cells?.[col.id];
          const value = (cell?.value || '').trim();
          if (!value) continue;
          const k = workKey(row.id, col.id);
          const start = isValidDate(row.date) ? row.date : '';
          index.set(k, {
            key: k,
            value,
            colName: col.name,
            date: start,
            endDate: start ? eventEndDate(start, cell) : '',
            predKeys: (cell.predecessors || []).map((pr) => pr.key),
          });
        }
      }
      const relatedLabel = (w) => `${w.colName} · “${truncate(w.value, 34)}”${w.date ? ` (${fmtDateShort(w.date)}${w.endDate && w.endDate > w.date ? ` → ${fmtDateShort(w.endDate)}` : ''})` : ''}`;
      const items = [];
      p.rows.forEach((row, ri) => {
        p.columns.forEach((col, ci) => {
          const cell = row.cells?.[col.id];
          const value = (cell?.value || '').trim();
          if (!value) return;
          if (!isValidDate(row.date)) {
            undated += 1;
            return;
          }
          const start = row.date;
          const endDate = eventEndDate(start, cell);
          const spanDays = 1 + (endDate ? diffDays(start, endDate) : 0);
          const ownKey = workKey(row.id, col.id);
          const preds = (cell.predecessors || [])
            .map((pr) => {
              const w = index.get(pr.key);
              return w ? { ...w, anchor: pr.anchor === 'end' ? 'end' : 'start' } : null;
            })
            .filter(Boolean);
          const succs = [...index.values()].filter((w) => w.predKeys.includes(ownKey));
          const colHex = safeHex(col.color, COLUMN_ORDER[ci % COLUMN_ORDER.length], true);
          items.push({
            project: p,
            projectId: p.id,
            projectName: p.name,
            projectColor: projectHex,
            rowId: row.id,
            colId: col.id,
            colIndex: ci,
            rowIndex: ri,
            colName: col.name,
            colColor: colHex,
            value,
            date: start,
            endDate,
            spanDays,
            done: cell?.done === true,
            doneAt: cell?.done === true ? cell.doneAt || '' : '',
            doneByUsername: cell?.done === true ? cell.doneByUsername || '' : '',
            fullKey: `${p.id}:${row.id}:${col.id}`,
            conflictList: conflicts.get(`${p.id}:${row.id}:${col.id}`) || [],
            predCount: preds.length,
            predNames: preds.map((w) => `${w.anchor === 'end' ? 'END' : 'START'} · ${relatedLabel(w)}`),
            succNames: succs.map(relatedLabel),
          });
        });
      });
      items.sort((a, b) => a.date.localeCompare(b.date) || a.rowIndex - b.rowIndex || a.colIndex - b.colIndex);
      rows.push(...items);
    });

    const scrollEl = $('#gantt-scroll');
    const axisW = effectiveGanttAxisWidth();
    state.ui.ganttAxisWCurrent = axisW;
    const viewportW = Math.max(280, scrollEl?.clientWidth || 960);
    const viewportH = Math.max(100, scrollEl?.clientHeight || 320);
    const timelineViewportW = Math.max(96, viewportW - axisW);
    const scale = clamp(state.ui.ganttScale, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
    state.ui.ganttScale = scale;
    state.ui.ganttEffectiveScale = scale;
    const base = {
      projects,
      included,
      rows,
      undated,
      projectCount: included.length,
      single: included.length === 1,
      conflicts,
      axisW,
      timelineViewportW,
      viewportW,
      viewportH,
      scale,
    };
    if (!rows.length) {
      return { ...base, empty: true, totalWorks: 0 };
    }

    // Only dates that actually contain an event get a timeline column.
    // Multi-day events occupy every calendar day from start through end.
    const dateSet = new Set();
    for (const w of rows) {
      const last = w.endDate || w.date;
      let d = w.date;
      let guard = 0;
      while (d <= last && guard <= MAX_EVENT_DAYS) {
        dateSet.add(d);
        d = addDays(d, 1);
        guard += 1;
      }
    }
    const dates = [...dateSet].sort();
    const dateIndex = new Map(dates.map((d, i) => [d, i]));
    const totalCols = dates.length;
    const start = dates[0];
    const end = dates[dates.length - 1];
    const dayW = GANTT_BASE_DAY_W * scale;

    // Lane heights are independent of horizontal zoom (video-editor style).
    const fallbackLaneH = defaultGanttLaneHeight(rows);
    const rowLayout = [];
    let cursorY = 0;
    for (const w of rows) {
      const stored = Number(state.ui.ganttRowHeights[w.fullKey]);
      const height = clamp(Number.isFinite(stored) && stored > 0 ? stored : fallbackLaneH, GANTT_ROW_MIN_H, GANTT_ROW_MAX_H);
      rowLayout.push({ top: cursorY, height, base: height });
      cursorY += height;
    }
    const gridH = cursorY;
    const totalW = totalCols * dayW;
    const gridW = totalW;

    return {
      ...base,
      empty: false,
      totalWorks: rows.length,
      start,
      end,
      dates,
      dateIndex,
      totalCols,
      dayW,
      rowLayout,
      totalW,
      gridW,
      gridH,
      compact: scale < 0.75,
    };
  }

  function ganttEmptyHTML(model) {
    if (!model.projects.length) {
      return `<div class="gantt-empty">
        <h3>NO PROJECTS YET.</h3>
        <p>Use the + beside the project tabs to add a project tab. Dated tasks are plotted here automatically.</p>
      </div>`;
    }
    if (!model.included.length) {
      return `<div class="gantt-empty">
        <h3>NO PROJECTS SELECTED.</h3>
        <p>Open the + in the view controls and add one or more projects to this Gantt chart.</p>
      </div>`;
    }
    const undatedNote = model.undated
      ? `${model.undated} named task${model.undated === 1 ? '' : 's'} still need${model.undated === 1 ? 's' : ''} a date. `
      : '';
    return `<div class="gantt-empty">
      <h3>NO SCHEDULED TASKS.</h3>
      <p>${esc(undatedNote)}Add a date and a task name in the editor above. Bars appear here, colored by column for one project or by tab for several projects.</p>
    </div>`;
  }

  function ganttRelatedList(names) {
    if (!names || !names.length) return '• none';
    const shown = names.slice(0, 4).map((n) => `• ${n}`);
    if (names.length > 4) shown.push(`• +${names.length - 4} more`);
    return shown.join('\n');
  }

  function ganttBarTip(w, model) {
    const dateLine = w.endDate && w.endDate > w.date
      ? `${fmtDateShort(w.date)} → ${fmtDateShort(w.endDate)} · ${w.spanDays} days`
      : `${fmtDateShort(w.date)} · ${weekdayShort(w.date)}`;
    let tip = `EVENT · ${w.project.name} / ${w.colName}\n“${truncate(w.value, 60)}”\n${dateLine}`;
    if (w.done) {
      const when = w.doneAt ? ` · ${fmtDateTime(w.doneAt)}` : '';
      const who = w.doneByUsername ? ` · by ${w.doneByUsername}` : '';
      tip += `\nSTATUS · ✓ DONE${when}${who}`;
    }
    tip += `\n\nANCESTORS\n${ganttRelatedList(w.predNames)}`;
    tip += `\n\nSUCCESSORS\n${ganttRelatedList(w.succNames)}`;
    if (w.conflictList.length) {
      tip += `\n\nDATE COLLISION · same date is also used in:\n${w.conflictList.map((c) => `• ${c.projectName} / ${c.colName}: “${truncate(c.value, 36)}”`).join('\n')}`;
    }
    tip += `\n\nClick to highlight this event in the editor.`;
    return tip;
  }

  function ganttInnerHTML(model) {
    const { dates, dayW, rowLayout, gridW, gridH, single, dateIndex } = model;
    const located = state.ui.locatedWork;

    // Month bands: only active event dates get a column, grouped by month.
    const months = [];
    for (const ds of dates) {
      const y = Number(ds.slice(0, 4));
      const m = Number(ds.slice(5, 7));
      const last = months[months.length - 1];
      if (!last || last.y !== y || last.m !== m) months.push({ y, m, count: 1 });
      else last.count += 1;
    }
    const monthsHTML = months.map((mo) => {
      const w = mo.count * dayW;
      let label;
      if (w < 56) label = MONTHS_SHORT[mo.m - 1];
      else if (w < 102) label = `${MONTHS_SHORT[mo.m - 1]} ${String(mo.y).slice(2)}`;
      else label = `${MONTHS_LONG[mo.m - 1]} ${mo.y}`;
      return `<div class="g-month" style="width:${w.toFixed(4)}px">${label}</div>`;
    }).join('');

    // Day cells (active dates only)
    const showDow = dayW >= 32;
    const showDayNum = dayW >= 12;
    let daysHTML = '';
    for (const ds of dates) {
      const dow = weekdayIndex(ds);
      const weekend = dow === 0 || dow === 6;
      const classes = ['g-day'];
      if (weekend) classes.push('is-weekend');
      let inner = '';
      if (showDow) inner += `<span class="g-dow">${WEEKDAYS_ONE[dow]}</span>`;
      if (showDayNum) inner += `<span>${Number(ds.slice(8, 10))}</span>`;
      daysHTML += `<div class="${classes.join(' ')}" style="width:${dayW.toFixed(4)}px">${inner}</div>`;
    }

    // Weekend shading for active weekend dates (no vertical today marker)
    let shading = '';
    dates.forEach((ds, i) => {
      const dow = weekdayIndex(ds);
      if (dow === 0 || dow === 6) {
        shading += `<div class="g-weekend" style="left:${(i * dayW).toFixed(2)}px"></div>`;
      }
    });

    // Axis rows + bars (horizontal zoom only; vertical size is fixed)
    let axisHTML = '';
    let barsHTML = '';
    let rowLinesHTML = '';

    model.rows.forEach((w, i) => {
      const metric = rowLayout[i];
      const rowH = metric.height;
      const hex = single ? w.colColor : w.projectColor;
      const barColor = rgba(hex, 0.74);
      const startIdx = dateIndex.get(w.date) ?? 0;
      const span = Math.max(1, w.spanDays || 1);
      const spanW = span * dayW;
      // Keep the same small gap on both sides of single- and multi-day bars.
      const gapX = dayW * 0.08;
      const barW = Math.max(2.5, spanW - gapX * 2);
      const padX = Math.max(0, (spanW - barW) / 2);
      const left = startIdx * dayW + padX;
      const barH = Math.max(7, Math.min(rowH - 4, rowH * 0.66));
      const top = metric.top + (rowH - barH) / 2;
      const name = single ? `${w.colName} · ${w.value}` : `${w.project.name} · ${w.colName} · ${w.value}`;
      const rowTip = ganttBarTip(w, model);
      const done = w.done === true;
      axisHTML += `<div class="g-axis-row ${done ? 'is-done' : ''}" style="height:${rowH.toFixed(2)}px;--bar-color:${rgba(hex, 0.78)}" data-tip="${escAttr(rowTip)}">
        <span class="g-row-swatch" aria-hidden="true"></span>
        <span class="g-row-text"><span class="g-row-name">${done ? '<span class="g-row-check" aria-hidden="true">✓</span>' : ''}${esc(name)}</span></span>
        <span class="g-row-resize" data-gantt-row-resize="${escAttr(w.fullKey)}" data-resize-base="${metric.base.toFixed(2)}" aria-hidden="true"></span>
      </div>`;
      rowLinesHTML += `<div class="g-hline" style="top:${(metric.top + rowH - 1).toFixed(2)}px"></div>`;
      const selected = located && located.projectId === w.projectId && located.rowId === w.rowId && located.colId === w.colId;
      const showLabel = barW >= 76 && rowH >= 22;
      const warn = w.conflictList.length ? `<span class="g-bar-warn" aria-hidden="true">${warnIconSvg()}</span>` : '';
      const doneMark = done ? '<span class="g-bar-done" aria-hidden="true">✓</span>' : '';
      barsHTML += `<button type="button" class="g-bar ${selected ? 'is-selected' : ''} ${done ? 'is-done' : ''}" data-action="gantt-locate" data-project-id="${escAttr(w.projectId)}" data-row-id="${escAttr(w.rowId)}" data-col-id="${escAttr(w.colId)}" aria-label="Locate ${escAttr(w.value)} in the editor${done ? ' — done' : ''}" style="left:${left.toFixed(2)}px;top:${top.toFixed(2)}px;width:${barW.toFixed(2)}px;height:${barH.toFixed(2)}px;--bar-color:${barColor}" data-tip="${escAttr(rowTip)}">${doneMark}${showLabel ? `<span class="g-bar-label">${esc(w.value)}</span>` : ''}${warn}</button>`;
    });

    return `<div class="gantt-inner ${model.compact ? 'is-compact' : ''}" style="--gantt-axis-w:${model.axisW}px">
      <div class="g-head">
        <div class="g-corner"><span class="g-corner-label">TASK / DATE</span><span class="g-axis-resize-handle" data-gantt-axis-resize role="separator" aria-orientation="vertical" aria-label="Resize task label column"></span></div>
        <div class="g-timeline-head" style="width:${gridW.toFixed(4)}px">
          <div class="g-months">${monthsHTML}</div>
          <div class="g-days">${daysHTML}</div>
        </div>
      </div>
      <div class="g-body">
        <div class="g-axis">${axisHTML}<span class="g-axis-resize-rail" data-gantt-axis-resize role="separator" aria-orientation="vertical" aria-label="Resize task label column"></span></div>
        <div class="g-grid" style="width:${gridW.toFixed(4)}px;height:${gridH.toFixed(2)}px;--day-w:${dayW.toFixed(4)}px;--grid-h:${gridH.toFixed(2)}px">
          ${rowLinesHTML}${shading}${barsHTML}
        </div>
      </div>
    </div>`;
  }

  function renderGanttChart({ preserveScroll = true, centerZoom = false, resetX = false, resetY = false } = {}) {
    applyBottomViewUi();
    if (state.ui.bottomView === 'map') {
      renderGanttMap({ preserveScroll, centerZoom });
      return;
    }
    const el = $('#gantt-scroll');
    if (!el) return;
    const old = {
      sl: el.scrollLeft,
      st: el.scrollTop,
      sw: el.scrollWidth,
      cw: el.clientWidth,
    };
    hideTooltip();
    const model = buildGanttModel();
    el.innerHTML = model.empty ? ganttEmptyHTML(model) : ganttInnerHTML(model);

    const nw = el.scrollWidth;
    if (resetX || !preserveScroll) {
      el.scrollLeft = 0;
    } else if (centerZoom && old.sw > 0 && nw !== old.sw) {
      el.scrollLeft = Math.max(0, (old.sl + old.cw / 2) / old.sw * nw - el.clientWidth / 2);
    } else {
      el.scrollLeft = Math.min(old.sl, Math.max(0, nw - el.clientWidth));
    }
    if (resetY || !preserveScroll) el.scrollTop = 0;
    else el.scrollTop = old.st;

    syncGanttUI();
  }

  function ganttZoomControlsHTML() {
    const pct = Math.round((state.ui.ganttEffectiveScale || state.ui.ganttScale || 1) * 100);
    return `<div class="zoom-controls">
      <span class="status-caption">ZOOM</span>
      <button type="button" class="zoom-readout zoom-edit-btn" data-zoom-readout="gantt" data-zoom-edit="gantt" aria-label="Gantt zoom ${pct}%. Click to type a custom percentage.">${pct}%</button>
      <button type="button" class="z-btn" data-action="gantt-zoom-out" aria-label="Zoom Gantt out">−</button>
      <input type="range" class="zoom-slider" data-zoom-slider="gantt" min="1" max="300" step="1" value="${clamp(pct, 1, 300)}" aria-label="Gantt zoom percentage">
      <button type="button" class="z-btn" data-action="gantt-zoom-in" aria-label="Zoom Gantt in">+</button>
      <button type="button" class="zoom-fit" data-action="gantt-full-length" data-tip="FULL LENGTH&#10;Fits every task lane inside the chart panel height.">FULL LENGTH</button>
      <button type="button" class="zoom-fit" data-action="gantt-full-width" data-tip="FULL WIDTH&#10;Fits every date in the chart across the panel width.">FULL WIDTH</button>
      <button type="button" class="zoom-reset ${pct === 100 ? 'is-active' : ''}" data-action="gantt-zoom-100" data-tip="RESET ZOOM TO 100%">100%</button>
    </div>`;
  }

  function ganttModeGroupHTML() {
    const modes = [
      ['tab', 'TAB', 'TAB VIEW\nFollows the active project tab. Use + to add more projects to the view.'],
      ['all', 'ALL', 'ALL VIEW\nShows every project in this book. Bars use tab colors when more than one project exists.'],
    ];
    return `<div class="mode-group" role="group" aria-label="Project view mode">${modes.map(([mode, label, tip]) => `<button type="button" class="mode-btn ${state.ui.ganttMode === mode ? 'is-active' : ''}" data-action="gantt-mode" data-mode="${mode}" aria-pressed="${state.ui.ganttMode === mode}" data-tip="${escAttr(tip)}">${label}</button>`).join('')}</div>`;
  }

  function chipHTML(project, { removable = false } = {}) {
    const hex = project.color || TAB_ORDER[0];
    return `<span class="view-chip" style="--chip-bg:${mixColor(hex, 0.22, DARK_SURFACE)};--chip-color:${hex};--chip-swatch:${rgba(hex, 0.88)}" data-tip="PROJECT / ${escAttr(project.name)}&#10;Tab color: ${escAttr(colorName(hex).toUpperCase())}">
      <span class="chip-swatch" aria-hidden="true"></span>
      <span class="chip-name">${esc(project.name)}</span>
      ${removable ? `<button type="button" class="chip-x" data-action="gantt-chip-remove" data-project-id="${escAttr(project.id)}" aria-label="Remove ${escAttr(project.name)} from view">×</button>` : ''}
    </span>`;
  }

  function ganttViewChipsHTML() {
    const projects = getProjects();
    const ui = state.ui;
    if (ui.ganttMode === 'all') {
      if (!projects.length) return `<span class="chips-empty">NO PROJECTS</span>`;
      return projects.map((p) => chipHTML(p)).join('');
    }
    const selected = ui.ganttSelected.length ? projects.filter((p) => ui.ganttSelected.includes(p.id)) : [];
    const active = activeProject();
    let chips = '';
    if (selected.length) {
      chips = selected.map((p) => chipHTML(p, { removable: true })).join('');
    } else if (active) {
      chips = chipHTML(active);
    } else {
      return `<span class="chips-empty">NO ACTIVE PROJECT</span>`;
    }
    return `${chips}<button type="button" class="chip-add" data-action="gantt-add-open" data-pop-trigger data-tip="ADD PROJECT TO VIEW&#10;Choose another project tab to show beside the selected projects." aria-label="Add project to view">+</button>`;
  }

  function ganttControlsHTML(mobile = false, surface = 'gantt') {
    const controls = surface === 'map' ? mapZoomControlsHTML() : ganttZoomControlsHTML();
    if (mobile) {
      return `<div class="status-left">
          <div class="sheet-row">${ganttModeGroupHTML()}</div>
          <div class="view-chips">${ganttViewChipsHTML()}</div>
        </div>${controls}`;
    }
    return `<div class="status-left">
        ${ganttModeGroupHTML()}
        <div class="view-chips">${ganttViewChipsHTML()}</div>
      </div>${controls}`;
  }

  function renderGanttControls() {
    const surface = state.ui.bottomView === 'map' ? 'map' : 'gantt';
    const isMap = surface === 'map';
    $('#gantt-status').innerHTML = ganttControlsHTML(false, surface);
    $('#gantt-sheet').innerHTML = `<div class="sheet-head"><span>${isMap ? 'MAP CONTROLS' : 'GANTT CONTROLS'}</span><button type="button" class="sheet-close" data-action="close-mobile-sheet" aria-label="Close ${isMap ? 'Map' : 'Gantt'} controls">×</button></div>${bottomTabsHTML({ mobile: true })}${ganttControlsHTML(true, surface)}`;
    syncGanttUI();
  }

  function renderGantt(opts = {}) {
    renderGanttChart(opts);
    renderGanttControls();
    syncGanttUI();
  }

  function syncGanttUI() {
    applyBottomViewUi();
    const pct = Math.round((state.ui.ganttEffectiveScale || state.ui.ganttScale || 1) * 100);
    $$('[data-zoom-readout="gantt"]').forEach((el) => {
      el.textContent = `${pct}%`;
      el.setAttribute('aria-label', `Gantt zoom ${pct}%. Click to type a custom percentage.`);
    });
    $$('[data-zoom-slider="gantt"]').forEach((el) => {
      el.value = String(clamp(pct, Number(el.min), Number(el.max)));
    });
    $$('[data-action="gantt-zoom-100"]').forEach((el) => {
      el.classList.toggle('is-active', pct === 100);
    });
    const mapPct = Math.round(clamp(Number(state.ui.mapScale) || 1, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX) * 100);
    $$('[data-zoom-readout="map"]').forEach((el) => {
      el.textContent = `${mapPct}%`;
      el.setAttribute('aria-label', `Map zoom ${mapPct}%. Click to type a custom percentage.`);
    });
    $$('[data-zoom-slider="map"]').forEach((el) => {
      el.value = String(clamp(mapPct, Number(el.min), Number(el.max)));
    });
    $$('[data-action="map-zoom-100"]').forEach((el) => {
      el.classList.toggle('is-active', mapPct === 100);
    });
  }

  function setGanttManualScale(scale, { centerZoom = true } = {}) {
    state.ui.ganttScale = clamp(scale, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
    renderGanttChart({ preserveScroll: true, centerZoom });
  }

  function zoomGanttByStep(direction) {
    const currentPct = (state.ui.ganttEffectiveScale || state.ui.ganttScale || 1) * 100;
    const nextPct = stepZoomPercent(currentPct, direction, GANTT_ZOOM_MIN * 100, GANTT_ZOOM_MAX * 100);
    setGanttManualScale(nextPct / 100, { centerZoom: true });
  }

  function resetGanttZoom() {
    setGanttManualScale(1, { centerZoom: true });
  }

  function fitGanttWidth() {
    const el = $('#gantt-scroll');
    if (!el) return;
    const model = buildGanttModel();
    if (model.empty) return;
    const baseTotalW = Math.max(1, model.totalCols * GANTT_BASE_DAY_W);
    const computeScale = () => {
      // Leave a 2px safety margin for borders / scrollbar layout changes.
      const available = Math.max(60, el.clientWidth - model.axisW - 2);
      return clamp(Math.floor((available / baseTotalW) * 10000) / 10000, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX);
    };
    let scale = computeScale();
    state.ui.ganttScale = scale;
    state.ui.ganttEffectiveScale = scale;
    renderGanttChart({ preserveScroll: true, centerZoom: false });
    // A vertical scrollbar can appear or disappear while layout settles; if any horizontal
    // overflow remains, refit once using the final scroll viewport width.
    if (el.scrollWidth > el.clientWidth) {
      const next = computeScale();
      if (next < scale) {
        scale = next;
        state.ui.ganttScale = scale;
        state.ui.ganttEffectiveScale = scale;
        renderGanttChart({ preserveScroll: true, centerZoom: false });
      }
    }
    el.scrollLeft = 0;
    syncGanttUI();
  }

  function fitGanttHeight() {
    const el = $('#gantt-scroll');
    if (!el) return;
    const model = buildGanttModel();
    if (model.empty || !model.rows.length) return;
    const available = Math.max(60, el.clientHeight - 40 - 3);
    const factor = available / Math.max(1, model.gridH);
    const fallbackLaneH = defaultGanttLaneHeight(model.rows);
    for (const w of model.rows) {
      const stored = Number(state.ui.ganttRowHeights[w.fullKey]);
      const base = clamp(Number.isFinite(stored) && stored > 0 ? stored : fallbackLaneH, GANTT_ROW_MIN_H, GANTT_ROW_MAX_H);
      state.ui.ganttRowHeights[w.fullKey] = clamp(Math.floor(base * factor), GANTT_ROW_MIN_H, GANTT_ROW_MAX_H);
    }
    saveGanttRowHeights();
    renderGanttChart({ preserveScroll: true, resetY: true });
    el.scrollTop = 0;
  }

  function finishZoomEdit(input, btn, target, apply) {
    if (!input || input.dataset.done === '1') return;
    input.dataset.done = '1';
    let value = null;
    if (apply) {
      const rawText = String(input.value).replace('%', '').trim();
      const raw = rawText ? Number(rawText) : NaN;
      if (Number.isFinite(raw)) {
        const rounded = Math.round(raw);
        value = target === 'editor'
          ? { kind: 'editor', zoom: clamp(rounded / 100, EDITOR_ZOOM_MIN, EDITOR_ZOOM_MAX) }
          : target === 'map'
            ? { kind: 'map', zoom: clamp(rounded / 100, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX) }
            : { kind: 'gantt', zoom: clamp(rounded / 100, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX) };
      }
    }
    btn.classList.remove('is-editing');
    input.remove();
    if (!value) return;
    if (value.kind === 'editor') setEditorZoom(value.zoom, { preserveCenter: true });
    else if (value.kind === 'map') setMapManualScale(value.zoom, { centerZoom: true });
    else setGanttManualScale(value.zoom, { centerZoom: true });
  }

  function startZoomEdit(btn) {
    if (!btn || btn.classList.contains('is-editing')) return;
    const target = btn.dataset.zoomEdit === 'map' ? 'map' : btn.dataset.zoomEdit === 'gantt' ? 'gantt' : 'editor';
    const min = target === 'editor' ? EDITOR_ZOOM_MIN * 100 : GANTT_ZOOM_MIN * 100;
    const max = target === 'editor' ? EDITOR_ZOOM_MAX * 100 : GANTT_ZOOM_MAX * 100;
    const current = target === 'editor'
      ? Math.round(state.ui.editorZoom * 100)
      : target === 'map'
        ? Math.round(clamp(Number(state.ui.mapScale) || 1, GANTT_ZOOM_MIN, GANTT_ZOOM_MAX) * 100)
        : Math.round((state.ui.ganttEffectiveScale || state.ui.ganttScale || 1) * 100);
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.className = 'zoom-edit-input';
    input.value = String(clamp(current, Math.round(min), Math.round(max)));
    input.setAttribute('aria-label', target === 'editor' ? 'Editor zoom percentage' : target === 'map' ? 'Map zoom percentage' : 'Gantt zoom percentage');
    btn.classList.add('is-editing');
    btn.after(input);
    input.focus();
    input.select();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finishZoomEdit(input, btn, target, true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishZoomEdit(input, btn, target, false);
      }
    });
    input.addEventListener('blur', () => finishZoomEdit(input, btn, target, true));
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  function scrollEditorToLocatedCell(rowId, colId) {
    const scroll = $('#editor-scroll');
    if (!scroll) return;
    const cell = scroll.querySelector(`.work-cell[data-row-id="${cssEscape(rowId)}"][data-col-id="${cssEscape(colId)}"]`);
    if (!cell) return;
    const sr = scroll.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    scroll.scrollLeft += (cr.left + cr.width / 2) - (sr.left + scroll.clientWidth / 2);
    scroll.scrollTop += (cr.top + cr.height / 2) - (sr.top + scroll.clientHeight / 2);
    const input = cell.querySelector('.work-input');
    if (input) input.focus({ preventScroll: true });
  }

  function clearLocatedWork() {
    if (!state.ui.locatedWork) return;
    clearLocatedCellHighlight();
    const active = document.activeElement;
    if (active && active.matches && active.matches('[data-work-input]')) active.blur();
  }

  function locateWorkInEditor(projectId, rowId, colId) {
    const p = getProject(projectId);
    const row = getRow(p, rowId);
    const col = getColumn(p, colId);
    if (!p || !row || !col) return;
    closePopover();
    closeTabMenu();
    hideTooltip();
    state.ui.locatedWork = { projectId, rowId, colId };

    if (state.ui.activeProjectId !== projectId) {
      state.ui.activeProjectId = projectId;
      updateActiveTabDom();
      renderEditor({ resetScroll: false });
    } else {
      // Re-render so the located highlight is applied cleanly without losing scroll position.
      const scroll = $('#editor-scroll');
      const keepX = scroll ? scroll.scrollLeft : 0;
      const keepY = scroll ? scroll.scrollTop : 0;
      renderEditor({ resetScroll: false });
      if (scroll) {
        scroll.scrollLeft = keepX;
        scroll.scrollTop = keepY;
      }
    }
    scrollEditorToLocatedCell(rowId, colId);
    selectCell('work', rowId, colId, { scroll: false });

    // Toggle highlight on the clicked Gantt bar / Map bar without rebuilding the chart.
    $$('#gantt-scroll .g-bar.is-selected').forEach((b) => b.classList.remove('is-selected'));
    const bar = document.querySelector(`#gantt-scroll .g-bar[data-project-id="${cssEscape(projectId)}"][data-row-id="${cssEscape(rowId)}"][data-col-id="${cssEscape(colId)}"]`);
    if (bar) bar.classList.add('is-selected');
    syncMapBarHighlight(projectId, rowId, colId);
  }

  // Inverse of locateWorkInEditor: clicking/focusing an event cell highlights its Gantt bar.
  function highlightWorkFromEditor(rowId, colId, { scrollBar = true } = {}) {
    const p = activeProject();
    const row = getRow(p, rowId);
    const col = getColumn(p, colId);
    const cell = row?.cells?.[col?.id];
    const hasEvent = !!(p && row && col && isValidDate(row.date) && cell?.value?.trim());
    if (!hasEvent) {
      // Clear highlight DOM directly so a just-focused input is not blurred.
      state.ui.locatedWork = null;
      for (const c of $$('#editor-scroll .work-cell.is-located')) c.classList.remove('is-located');
      for (const b of $$('#gantt-scroll .g-bar.is-selected, #gantt-scroll .map-bar.is-selected')) b.classList.remove('is-selected');
      return;
    }
    state.ui.locatedWork = { projectId: p.id, rowId, colId };
    for (const c of $$('#editor-scroll .work-cell.is-located')) c.classList.remove('is-located');
    const cellEl = document.querySelector(`#editor-scroll .work-cell[data-row-id="${cssEscape(rowId)}"][data-col-id="${cssEscape(colId)}"]`);
    if (cellEl) cellEl.classList.add('is-located');
    for (const b of $$('#gantt-scroll .g-bar.is-selected')) b.classList.remove('is-selected');
    syncMapBarHighlight(p.id, rowId, colId);
    const bar = document.querySelector(`#gantt-scroll .g-bar[data-project-id="${cssEscape(p.id)}"][data-row-id="${cssEscape(rowId)}"][data-col-id="${cssEscape(colId)}"]`);
    if (!bar) return;
    bar.classList.add('is-selected');
    if (!scrollBar) return;
    const gs = $('#gantt-scroll');
    if (!gs) return;
    const sr = gs.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const axisW = effectiveGanttAxisWidth();
    const leftBound = sr.left + axisW + 6;
    const rightBound = sr.right - 6;
    const topBound = sr.top + 40 + 4;
    const bottomBound = sr.bottom - 6;
    let dx = 0;
    let dy = 0;
    // A bar wider than the visible timeline cannot be shown in full; align its start
    // instead of jumping to its end (which hides the start behind the sticky axis).
    if (br.width > Math.max(0, rightBound - leftBound)) {
      dx = br.left - leftBound - 4;
    } else if (br.left < leftBound) {
      dx = br.left - leftBound - 4;
    } else if (br.right > rightBound) {
      dx = br.right - rightBound + 4;
    }
    if (br.top < topBound) dy = br.top - topBound - 4;
    else if (br.bottom > bottomBound) dy = br.bottom - bottomBound + 4;
    if (dx) gs.scrollLeft += dx;
    if (dy) gs.scrollTop += dy;
  }

  function setGanttMode(mode) {
    if (mode === 'multi') mode = 'tab';
    if (!['tab', 'all'].includes(mode)) return;
    if (state.ui.ganttMode === mode) return;
    state.ui.ganttMode = mode;
    closePopover();
    hideTooltip();
    renderGantt({ preserveScroll: false });
  }

  function removeGanttSelection(projectId) {
    if (!projectId || state.ui.ganttMode === 'all' || !state.ui.ganttSelected.includes(projectId)) return;
    const remaining = state.ui.ganttSelected.filter((id) => id !== projectId);
    // When closing chips leaves a single chart project, make it the active editor tab too
    // so the top tabs and the chart always agree.
    if (remaining.length === 1) {
      const only = getProject(remaining[0]);
      if (only) {
        state.ui.ganttSelected = [];
        state.ui.activeProjectId = only.id;
        state.ui.locatedWork = null;
        closePopover({ runCancel: false });
        closeTabMenu();
        closeMobileSheets();
        hideTooltip();
        updateActiveTabDom();
        renderEditor({ resetScroll: true });
        renderGantt({ preserveScroll: false });
        return;
      }
    }
    state.ui.ganttSelected = remaining;
    closePopover({ runCancel: false });
    hideTooltip();
    renderGantt({ preserveScroll: false });
  }

  function addGanttSelection(projectId) {
    const p = getProject(projectId);
    if (!p) return;
    const projects = getProjects();
    const valid = state.ui.ganttSelected.filter((id) => projects.some((x) => x.id === id));
    if (valid.length) {
      if (!valid.includes(projectId)) valid.push(projectId);
      state.ui.ganttSelected = valid;
    } else {
      const active = activeProject();
      state.ui.ganttSelected = active && active.id !== projectId ? [active.id, projectId] : [projectId];
    }
    closePopover({ runCancel: false });
    hideTooltip();
    renderGantt({ preserveScroll: false });
  }

  /* ======================================================================
     SPLITTER
     ====================================================================== */

  function applySplit(frac = state.ui.splitFrac) {
    const ws = $('#workspace');
    if (!ws) return;
    const total = ws.clientHeight;
    if (total <= 0) return;
    const sp = 10;
    const usable = total - sp;
    if (usable <= 0) return;
    const desired = clamp(Number.isFinite(frac) ? frac : 0.5, 0.05, 0.95);
    const minTop = Math.min(110, usable * 0.3);
    const minBot = Math.min(110, usable * 0.3);
    const right = Math.max(minTop, usable - minBot);
    const top = clamp(desired * usable, minTop, right);
    ws.style.gridTemplateRows = `${Math.round(top)}px ${sp}px minmax(0,1fr)`;
    state.ui.splitTop = Math.round(top);
  }

  function persistSplit() {
    try {
      localStorage.setItem('spt.splitFrac', String(state.ui.splitFrac));
    } catch {
      /* ignore */
    }
  }

  function setupSplitter() {
    const splitter = $('#splitter');
    let drag = null;

    const onMove = (e) => {
      if (!drag) return;
      const ws = $('#workspace');
      const total = ws.clientHeight;
      const usable = total - 10;
      const right = Math.max(drag.minTop, usable - drag.minBot);
      const top = clamp(drag.startTop + (e.clientY - drag.startY), drag.minTop, right);
      ws.style.gridTemplateRows = `${Math.round(top)}px 10px minmax(0,1fr)`;
      state.ui.splitTop = Math.round(top);
      state.ui.splitFrac = clamp(top / usable, 0.05, 0.95);
    };

    const onUp = (e) => {
      if (!drag) return;
      drag = null;
      state.ui.dragging = false;
      document.body.classList.remove('is-resizing');
      splitter.classList.remove('is-dragging');
      try {
        splitter.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      persistSplit();
      if (state.screen === 'app' && state.activeBook) {
        renderGanttChart({ preserveScroll: true });
        syncGanttUI();
      }
    };

    splitter.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const ws = $('#workspace');
      const total = ws.clientHeight;
      const usable = total - 10;
      if (usable <= 0) return;
      e.preventDefault();
      const minTop = Math.min(110, usable * 0.3);
      const minBot = Math.min(110, usable * 0.3);
      drag = {
        startY: e.clientY,
        startTop: state.ui.splitTop || Math.round(usable * state.ui.splitFrac),
        minTop,
        minBot,
      };
      state.ui.dragging = true;
      document.body.classList.add('is-resizing');
      splitter.classList.add('is-dragging');
      try {
        splitter.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    });
    splitter.addEventListener('pointermove', onMove);
    splitter.addEventListener('pointerup', onUp);
    splitter.addEventListener('pointercancel', onUp);

    splitter.addEventListener('keydown', (e) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const ws = $('#workspace');
      const usable = ws.clientHeight - 10;
      if (usable <= 0) return;
      let frac = state.ui.splitFrac;
      if (e.key === 'ArrowUp') frac -= 0.03;
      else if (e.key === 'ArrowDown') frac += 0.03;
      else if (e.key === 'Home') frac = 0.2;
      else if (e.key === 'End') frac = 0.8;
      state.ui.splitFrac = clamp(frac, 0.05, 0.95);
      applySplit(state.ui.splitFrac);
      persistSplit();
      if (state.activeBook) renderGanttChart({ preserveScroll: true });
    });
  }

  /* ======================================================================
     DRAGGABLE COLUMN / LANE SIZES
     ====================================================================== */

  function columnResizeBounds(key) {
    if (key === 'date') return { min: 100, max: 320 };
    if (key === 'ends') return { min: 78, max: 98 };
    return { min: 120, max: 480 };
  }

  function columnResizeWidth(project, key) {
    if (key === 'date') return Math.round(Number(project.dateWidth) || 124);
    if (key === 'ends') return Math.round(Number(project.endsWidth) || 88);
    return Math.round(Number(getColumn(project, key)?.width) || 200);
  }

  function applyEditorColumnWidth(project, key, width) {
    if (key === 'date') project.dateWidth = width;
    else if (key === 'ends') project.endsWidth = width;
    else {
      const col = getColumn(project, key);
      if (!col) return;
      col.width = width;
    }
    const sheet = $('#editor-scroll .editor-sheet');
    if (sheet) sheet.style.gridTemplateColumns = editorGridTemplate(project);
  }

  function onColumnResizeMove(e) {
    if (!colResizeDrag) return;
    const d = colResizeDrag;
    const dx = (e.clientX - d.startX) / Math.max(0.1, state.ui.editorZoom || 1);
    const next = Math.round(clamp(d.startWidth + dx, d.bounds.min, d.bounds.max));
    if (next === columnResizeWidth(d.project, d.key)) return;
    applyEditorColumnWidth(d.project, d.key, next);
    d.changed = true;
  }

  function onColumnResizeEnd() {
    if (!colResizeDrag) return;
    const d = colResizeDrag;
    colResizeDrag = null;
    document.body.classList.remove('is-resizing-col');
    window.removeEventListener('pointermove', onColumnResizeMove);
    window.removeEventListener('pointerup', onColumnResizeEnd);
    window.removeEventListener('pointercancel', onColumnResizeEnd);
    for (const handle of $$('#editor-scroll .col-resize-handle.is-dragging')) handle.classList.remove('is-dragging');
    if (d.changed && d.project === activeProject()) markDirty();
  }

  function setupEditorColumnResize() {
    const scroll = $('#editor-scroll');
    if (!scroll) return;
    scroll.addEventListener('pointerdown', (e) => {
      const handle = e.target instanceof Element ? e.target.closest('[data-resize-col]') : null;
      if (!handle) return;
      if (!ensureCanEdit()) return;
      const project = activeProject();
      if (!project) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const key = handle.dataset.resizeCol;
      if (key !== 'date' && key !== 'ends' && !getColumn(project, key)) return;
      e.preventDefault();
      e.stopPropagation();
      closePopover({ runCancel: false });
      hideTooltip();
      colResizeDrag = {
        key,
        project,
        startX: e.clientX,
        startWidth: columnResizeWidth(project, key),
        bounds: columnResizeBounds(key),
        changed: false,
      };
      handle.classList.add('is-dragging');
      document.body.classList.add('is-resizing-col');
      try {
        scroll.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      window.addEventListener('pointermove', onColumnResizeMove);
      window.addEventListener('pointerup', onColumnResizeEnd);
      window.addEventListener('pointercancel', onColumnResizeEnd);
    });
  }

  /* ---- Resizable project tabs (top tab bar) ---- */

  function tabWidthCurrent(project, tabEl) {
    const stored = Number(project?.tabWidth);
    if (Number.isFinite(stored) && stored > 0) return Math.round(clamp(stored, TAB_MIN_W, TAB_MAX_W));
    return Math.round(tabEl?.getBoundingClientRect().width || 128);
  }

  function onTabResizeMove(e) {
    if (!tabResizeDrag) return;
    const d = tabResizeDrag;
    const next = Math.round(clamp(d.startWidth + (e.clientX - d.startX), TAB_MIN_W, TAB_MAX_W));
    if (next === d.lastWidth) return;
    d.lastWidth = next;
    d.changed = true;
    d.project.tabWidth = next;
    if (d.tabEl) {
      d.tabEl.style.width = `${next}px`;
      d.tabEl.classList.add('is-resized');
    }
  }

  function onTabResizeEnd() {
    if (!tabResizeDrag) return;
    const d = tabResizeDrag;
    tabResizeDrag = null;
    document.body.classList.remove('is-resizing-tab');
    window.removeEventListener('pointermove', onTabResizeMove);
    window.removeEventListener('pointerup', onTabResizeEnd);
    window.removeEventListener('pointercancel', onTabResizeEnd);
    if (d.handle) d.handle.classList.remove('is-dragging');
    if (d.changed) {
      pushUndo('tab resize', d.before);
      markDirty();
    }
  }

  function setupTabResize() {
    const bar = $('#tabbar');
    if (!bar) return;
    bar.addEventListener('pointerdown', (e) => {
      const handle = e.target instanceof Element ? e.target.closest('[data-tab-resize]') : null;
      if (!handle) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!ensureCanEdit()) return;
      const project = getProject(handle.dataset.tabResize);
      const tabEl = handle.closest('.tab');
      if (!project || !tabEl) return;
      e.preventDefault();
      e.stopPropagation();
      closePopover({ runCancel: false });
      hideTooltip();
      const startWidth = tabWidthCurrent(project, tabEl);
      tabResizeDrag = {
        project,
        tabEl,
        handle,
        startX: e.clientX,
        startWidth,
        lastWidth: startWidth,
        changed: false,
        before: cloneBookState(),
      };
      handle.classList.add('is-dragging');
      document.body.classList.add('is-resizing-tab');
      try {
        bar.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      window.addEventListener('pointermove', onTabResizeMove);
      window.addEventListener('pointerup', onTabResizeEnd);
      window.addEventListener('pointercancel', onTabResizeEnd);
    });
    bar.addEventListener('dblclick', (e) => {
      const handle = e.target instanceof Element ? e.target.closest('[data-tab-resize]') : null;
      if (!handle) return;
      e.preventDefault();
      e.stopPropagation();
      if (!ensureCanEdit()) return;
      const project = getProject(handle.dataset.tabResize);
      if (!project) return;
      const before = cloneBookState();
      project.tabWidth = 0;
      pushUndo('tab resize', before);
      renderTabs();
      markDirty();
      showToast('Tab width reset.');
    });
  }

  /* ---- Excel-style drag selection inside the editor grid ---- */

  function onRangeDragMove(e) {
    if (!rangeDrag || e.pointerId !== rangeDrag.pointerId) return;
    const d = rangeDrag;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
      const project = getProject(d.projectId);
      if (!project) {
        onRangeDragEnd(e);
        return;
      }
      d.moved = true;
      closePopover({ runCancel: false });
      closeTabMenu();
      hideTooltip();
      document.body.classList.add('is-selecting-range');
      selectCell(d.startRef.kind, d.startRef.rowId, d.startRef.colId, { scroll: false });
      state.ui.rangeSelection = {
        projectId: project.id,
        r0: d.startRi,
        r1: d.startRi,
        c0: d.startGc,
        c1: d.startGc,
      };
      applyRangeSelectionDom(project);
      try {
        $('#editor-scroll')?.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    e.preventDefault();
    const project = getProject(d.projectId);
    if (!project) return;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const cellEl = under && under.closest ? under.closest('#editor-scroll .e-cell[data-row-id]') : null;
    if (!cellEl || cellEl.classList.contains('add-col-cell')) return;
    const pos = cellGridIndex(project, cellEl);
    if (!pos) return;
    if (pos.ri === d.lastRi && pos.gc === d.lastGc && state.ui.rangeSelection) return;
    d.lastRi = pos.ri;
    d.lastGc = pos.gc;
    state.ui.rangeSelection = {
      projectId: project.id,
      r0: Math.min(d.startRi, pos.ri),
      r1: Math.max(d.startRi, pos.ri),
      c0: Math.min(d.startGc, pos.gc),
      c1: Math.max(d.startGc, pos.gc),
    };
    applyRangeSelectionDom(project);
  }

  function onRangeDragEnd(e) {
    if (!rangeDrag) return;
    if (e && e.pointerId !== undefined && e.pointerId !== rangeDrag.pointerId) return;
    const d = rangeDrag;
    rangeDrag = null;
    window.removeEventListener('pointermove', onRangeDragMove);
    window.removeEventListener('pointerup', onRangeDragEnd);
    window.removeEventListener('pointercancel', onRangeDragEnd);
    document.body.classList.remove('is-selecting-range');
    try {
      $('#editor-scroll')?.releasePointerCapture(d.pointerId);
    } catch {
      /* ignore */
    }
    if (d.moved) {
      rangeDragSuppressClick = true;
      if (rangeDragSuppressTimer) clearTimeout(rangeDragSuppressTimer);
      rangeDragSuppressTimer = setTimeout(() => {
        rangeDragSuppressClick = false;
        rangeDragSuppressTimer = null;
      }, 300);
      if (e && e.cancelable) e.preventDefault();
    }
  }

  function setupEditorRangeSelection() {
    const scroll = $('#editor-scroll');
    if (!scroll) return;
    scroll.addEventListener('pointerdown', (e) => {
      if (state.screen !== 'app' || !state.activeBook) return;
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (popover && popover.type === 'predadd' && !isReadOnly()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest('.col-resize-handle, .add-col-cell, .row-del, .cell-tools, .menu-btn, .conflict-btn, .head-add, .add-head, .row-add')) return;
      const cellEl = target.closest('#editor-scroll .e-cell[data-row-id]');
      if (!cellEl || cellEl.classList.contains('add-col-cell')) return;
      if (cellEl.closest('.work-cell.is-editing')) return;
      const project = activeProject();
      if (!project) return;
      const ref = refForEditorCell(cellEl);
      const pos = cellGridIndex(project, cellEl);
      if (!ref || !pos) return;
      rangeDrag = {
        projectId: project.id,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startRef: ref,
        startRi: pos.ri,
        startGc: pos.gc,
        lastRi: pos.ri,
        lastGc: pos.gc,
        moved: false,
      };
      window.addEventListener('pointermove', onRangeDragMove);
      window.addEventListener('pointerup', onRangeDragEnd);
      window.addEventListener('pointercancel', onRangeDragEnd);
    });
  }

  function onGanttResizeMove(e) {
    if (!ganttResizeDrag) return;
    const d = ganttResizeDrag;
    if (d.mode === 'axis') {
      const next = Math.round(clamp(d.startAxis + (e.clientX - d.startX), 150, 420));
      if (next === state.ui.ganttAxisWCurrent) return;
      state.ui.ganttAxisW = next;
      d.changed = true;
      try {
        localStorage.setItem('spt.ganttAxisW', String(next));
      } catch {
        /* ignore */
      }
      renderGanttChart({ preserveScroll: true });
    } else {
      const next = Math.round(clamp(d.startBase + (e.clientY - d.startY), GANTT_ROW_MIN_H, GANTT_ROW_MAX_H));
      const stored = Number(state.ui.ganttRowHeights[d.key]);
      const currentBase = Math.round(Number.isFinite(stored) && stored > 0 ? stored : d.startBase);
      if (next === currentBase) return;
      state.ui.ganttRowHeights[d.key] = next;
      d.changed = true;
      saveGanttRowHeights();
      renderGanttChart({ preserveScroll: true });
    }
  }

  function onGanttResizeEnd() {
    if (!ganttResizeDrag) return;
    ganttResizeDrag = null;
    document.body.classList.remove('is-resizing-col', 'is-resizing-row');
    window.removeEventListener('pointermove', onGanttResizeMove);
    window.removeEventListener('pointerup', onGanttResizeEnd);
    window.removeEventListener('pointercancel', onGanttResizeEnd);
  }

  function setupGanttResize() {
    const scroll = $('#gantt-scroll');
    if (!scroll) return;
    scroll.addEventListener('pointerdown', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const axisHandle = target.closest('[data-gantt-axis-resize]');
      if (axisHandle) {
        e.preventDefault();
        e.stopPropagation();
        closePopover({ runCancel: false });
        hideTooltip();
        ganttResizeDrag = {
          mode: 'axis',
          startX: e.clientX,
          startAxis: effectiveGanttAxisWidth(),
          changed: false,
        };
        document.body.classList.add('is-resizing-col');
        try {
          scroll.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        window.addEventListener('pointermove', onGanttResizeMove);
        window.addEventListener('pointerup', onGanttResizeEnd);
        window.addEventListener('pointercancel', onGanttResizeEnd);
        return;
      }

      const rowHandle = target.closest('[data-gantt-row-resize]');
      if (rowHandle) {
        e.preventDefault();
        e.stopPropagation();
        closePopover({ runCancel: false });
        hideTooltip();
        ganttResizeDrag = {
          mode: 'row',
          key: rowHandle.dataset.ganttRowResize,
          startY: e.clientY,
          startBase: Number(rowHandle.dataset.resizeBase) || GANTT_BASE_ROW_H,
          changed: false,
        };
        document.body.classList.add('is-resizing-row');
        try {
          scroll.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        window.addEventListener('pointermove', onGanttResizeMove);
        window.addEventListener('pointerup', onGanttResizeEnd);
        window.addEventListener('pointercancel', onGanttResizeEnd);
      }
    });
  }

  /* ======================================================================
     MOBILE SHEETS
     ====================================================================== */

  function syncMobileSheetDom() {
    const open = state.ui.openMobileSheet;
    const editorSheet = $('#editor-sheet');
    const ganttSheet = $('#gantt-sheet');
    const editorFab = $('#editor-fab');
    const ganttFab = $('#gantt-fab');
    if (editorSheet) {
      editorSheet.classList.toggle('is-open', open === 'editor');
      if (open !== 'editor') {
        editorSheet.style.right = '';
        editorSheet.style.bottom = '';
        editorSheet.style.maxHeight = '';
      }
    }
    if (ganttSheet) {
      ganttSheet.classList.toggle('is-open', open === 'gantt');
      if (open !== 'gantt') {
        ganttSheet.style.right = '';
        ganttSheet.style.bottom = '';
        ganttSheet.style.maxHeight = '';
      }
    }
    if (editorFab) {
      editorFab.classList.toggle('is-open', open === 'editor');
      editorFab.setAttribute('aria-expanded', String(open === 'editor'));
    }
    if (ganttFab) {
      ganttFab.classList.toggle('is-open', open === 'gantt');
      ganttFab.setAttribute('aria-expanded', String(open === 'gantt'));
    }
    if (open) {
      const sheetEl = open === 'editor' ? editorSheet : ganttSheet;
      const fabEl = open === 'editor' ? editorFab : ganttFab;
      if (sheetEl && fabEl) {
        const r = fabEl.getBoundingClientRect();
        sheetEl.style.right = `${Math.max(10, window.innerWidth - r.right)}px`;
        sheetEl.style.bottom = `${Math.max(10, window.innerHeight - r.top + 8)}px`;
        sheetEl.style.maxHeight = `${Math.max(160, r.top - 16)}px`;
      }
    }
  }

  function closeMobileSheets() {
    if (!state.ui.openMobileSheet) return;
    state.ui.openMobileSheet = null;
    syncMobileSheetDom();
  }

  function toggleMobileSheet(which) {
    state.ui.openMobileSheet = state.ui.openMobileSheet === which ? null : which;
    syncMobileSheetDom();
  }

  /* ======================================================================
     MODALS + REMOVAL LOG
     ====================================================================== */

  function logEmptyHTML(message = 'No tab removals recorded in this book yet.') {
    return `<div class="log-empty"><b>NO REMOVALS RECORDED.</b><span>${esc(message)} Confirmed tab removals appear here with the time and the account ID that removed them.</span></div>`;
  }

  function logEntryHTML(entry, index) {
    const hex = entry.color || '#666666';
    const rows = entry.rows ?? '—';
    const works = entry.works ?? '—';
    const cols = entry.columns ?? '—';
    return `<article class="log-entry">
      <div class="log-index">${String(index + 1).padStart(2, '0')}</div>
      <div class="log-swatch" style="--swatch:${rgba(hex, 0.62)}"></div>
      <div>
        <div class="log-title">${esc(entry.projectName || 'Untitled project')}</div>
        <div class="log-meta">REMOVED ${esc(fmtDateTime(entry.removedAt).toUpperCase())}</div>
        <div class="log-meta is-id">BY ${esc(entry.removedByUsername || 'unknown')} · ID ${esc(fmtUserRef(entry.removedBy || 'unknown'))}</div>
        <div class="log-meta">${esc(String(rows))} ROW${String(rows) === '1' ? '' : 'S'} · ${esc(String(works))} TASK${String(works) === '1' ? '' : 'S'} · ${esc(String(cols))} COL</div>
      </div>
    </article>`;
  }

  function openModal(html, kind = 'modal') {
    const root = $('#modal-root');
    const wasOpen = !root.hidden && modalKind === kind;
    hideTooltip();
    root.innerHTML = html;
    root.hidden = false;
    modalKind = kind;
    document.body.classList.add('modal-open');
    if (wasOpen) return; // re-render of the same modal: don't steal focus
    requestAnimationFrame(() => {
      const focusEl = root.querySelector('[data-autofocus]') || root.querySelector('input, button, [tabindex]');
      if (focusEl) focusEl.focus();
    });
  }

  function closeModal() {
    const root = $('#modal-root');
    if (!root) return;
    root.innerHTML = '';
    root.hidden = true;
    modalKind = null;
    document.body.classList.remove('modal-open');
  }

  function openConfirmModal({ barLabel, kicker, titleHtml, copyHtml, stats = [], confirmLabel, confirmAction, data = {}, cancelLabel = 'CANCEL' }) {
    closePopover();
    hideTooltip();
    const statsHTML = stats.length
      ? `<div class="modal-stats">${stats.map((s) => `<div class="modal-stat"><b>${esc(String(s.value))}</b><span>${esc(s.label)}</span></div>`).join('')}</div>`
      : '';
    const dataAttrs = Object.entries(data)
      .map(([k, v]) => `data-${escAttr(k)}="${escAttr(v)}"`)
      .join(' ');
    openModal(`<div class="modal-backdrop" data-backdrop>
      <div class="modal modal-small" role="dialog" aria-modal="true" aria-label="${escAttr(barLabel)}">
        <div class="modal-bar"><span>${esc(barLabel)}</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
        <div class="modal-body">
          <p class="modal-kicker">${esc(kicker)}</p>
          <h2>${titleHtml}</h2>
          <p class="modal-copy">${copyHtml}</p>
          ${statsHTML}
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" data-action="modal-close" data-autofocus>${esc(cancelLabel)}</button>
            <button type="button" class="btn btn-solid" data-action="${confirmAction}" ${dataAttrs}>${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>
    </div>`);
  }

  function openNewBookModal() {
    closePopover();
    hideTooltip();
    openModal(`<div class="modal-backdrop" data-backdrop>
      <div class="modal modal-small" role="dialog" aria-modal="true" aria-labelledby="new-book-title">
        <div class="modal-bar"><span>NEW BOOK / LIBRARY</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
        <form id="new-book-form" class="modal-body" novalidate>
          <p class="modal-kicker">CREATE A WORKSPACE</p>
          <h2 id="new-book-title">Name your book.</h2>
          <p class="modal-copy">A book holds parallel projects as tabs. It opens with a starter project, three colored task columns and six empty rows. You can rename or remove tabs inside.</p>
          <label class="field-label" for="new-book-name">BOOK NAME</label>
          <input id="new-book-name" name="name" type="text" maxlength="60" placeholder="e.g. Q1 Launch" autocomplete="off" spellcheck="false" data-autofocus>
          <div id="new-book-error" class="form-error" hidden></div>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" data-action="modal-close">CANCEL</button>
            <button type="submit" class="btn btn-solid" id="new-book-submit">CREATE BOOK →</button>
          </div>
        </form>
      </div>
    </div>`);
  }

  function openDeleteBookModal(bookId) {
    const book = state.books.find((b) => b.id === bookId);
    if (!book) return;
    openConfirmModal({
      barLabel: 'CONFIRM / DELETE BOOK',
      kicker: 'BOOK REMOVAL',
      titleHtml: `Delete <span class="danger-word">“${esc(book.name)}”</span>?`,
      copyHtml: `This permanently deletes the whole book: <strong>${book.projectCount} project${book.projectCount === 1 ? '' : 's'}</strong>, <strong>${book.workCount} task${book.workCount === 1 ? '' : 's'}</strong> and its removal log. This cannot be undone.`,
      stats: [{ value: book.projectCount, label: 'PROJECTS' }, { value: book.workCount, label: 'TASKS' }],
      confirmLabel: 'DELETE BOOK',
      confirmAction: 'confirm-delete-book',
      data: { 'book-id': book.id },
      cancelLabel: 'KEEP BOOK',
    });
  }

  function openRemoveProjectModal(projectId) {
    const p = getProject(projectId);
    const book = getBook();
    if (!p || !book) return;
    closePopover();
    hideTooltip();
    const works = countProjectWorks(p);
    const logs = book.state.removalLog || [];
    const history = logs.length ? logs.map((e, i) => logEntryHTML(e, i)).join('') : logEmptyHTML();
    openModal(`<div class="modal-backdrop" data-backdrop>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="remove-project-title">
        <div class="modal-bar"><span>WARNING / TAB REMOVAL · ${esc(book.name.toUpperCase())}</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
        <div class="modal-remove-grid">
          <div class="modal-main">
            <p class="modal-kicker">CONFIRM BEFORE REMOVING</p>
            <h2 id="remove-project-title">Remove <span class="danger-word">“${esc(p.name)}”</span>?</h2>
            <p class="modal-copy">This deletes the project tab and its schedule from <strong>${esc(book.name)}</strong>. The removal is stamped with your account and logged with the time and account ID. This action cannot be undone.</p>
            <div class="modal-stats">
              <div class="modal-stat"><b>${p.rows.length}</b><span>ROWS</span></div>
              <div class="modal-stat"><b>${works}</b><span>TASKS</span></div>
              <div class="modal-stat"><b>${p.columns.length}</b><span>COLUMNS</span></div>
            </div>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" data-action="modal-close" data-autofocus>KEEP PROJECT</button>
              <button type="button" class="btn btn-solid" data-action="confirm-remove-project" data-project-id="${escAttr(p.id)}">REMOVE PROJECT</button>
            </div>
          </div>
          <aside class="modal-history" aria-label="Removal history">
            <div class="modal-history-head"><span>REMOVAL LOG</span><span>${logs.length} ENTR${logs.length === 1 ? 'Y' : 'IES'}</span></div>
            <div class="modal-history-list">${history}</div>
          </aside>
        </div>
      </div>
    </div>`);
  }

  function openRemovalDrawer() {
    const book = getBook();
    if (!book) return;
    closePopover();
    hideTooltip();
    const logs = book.state.removalLog || [];
    const body = logs.length ? logs.map((e, i) => logEntryHTML(e, i)).join('') : logEmptyHTML();
    openModal(`<div class="drawer-backdrop" data-backdrop>
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="Removal log">
        <div class="drawer-head"><span>REMOVAL LOG / ${esc(book.name.toUpperCase())}</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close removal log">×</button></div>
        <div class="drawer-sub"><b>${logs.length} REMOVAL${logs.length === 1 ? '' : 'S'}</b> recorded in this book. Every confirmed tab removal is stamped with time, username and account ID.</div>
        <div class="drawer-body">${body}</div>
      </aside>
    </div>`, 'drawer');
  }

  function removeProjectById(projectId) {
    if (!ensureCanEdit()) return null;
    const book = getBook();
    const p = getProject(projectId);
    if (!book || !p) return null;
    const before = cloneBookState();
    const projects = getProjects();
    const idx = projects.findIndex((x) => x.id === projectId);
    const entry = {
      id: uid('rm'),
      projectId: p.id,
      projectName: p.name,
      color: p.color,
      removedAt: nowIso(),
      removedBy: state.user.id,
      removedByUsername: state.user.username,
      rows: p.rows.length,
      works: countProjectWorks(p),
      columns: p.columns.length,
    };
    projects.splice(idx, 1);
    book.state.removalLog.unshift(entry);
    state.ui.ganttSelected = state.ui.ganttSelected.filter((id) => id !== projectId);
    const removedActive = state.ui.activeProjectId === projectId;
    if (removedActive) {
      const next = projects[Math.min(idx, projects.length - 1)] || projects[projects.length - 1] || null;
      state.ui.activeProjectId = next?.id || null;
      if (state.ui.ganttSelected.length <= 1) state.ui.ganttSelected = [];
    }
    if (!projects.length) state.ui.ganttMode = 'tab';
    if (state.ui.locatedWork && state.ui.locatedWork.projectId === projectId) state.ui.locatedWork = null;
    pushUndo('remove project', before);
    closePopover({ runCancel: false });
    hideTooltip();
    renderTabs();
    renderEditor({ resetScroll: false });
    renderGantt({ preserveScroll: false });
    markDirty();
    showToast(`Project “${truncate(p.name, 28)}” removed · logged to ${fmtUserRef(state.user.id)}`);
    return entry;
  }

  /* ======================================================================
     CLOUD MODE — LIVE REFRESH, SHARING, ADMIN
     ====================================================================== */

  let shareState = null;
  let adminState = null;
  let cloudPollTimer = null;
  let cloudPollBusy = false;
  let cloudBooksPollAt = 0;

  function startCloudPolling() {
    if (!isCloud() || cloudPollTimer) return;
    cloudPollTimer = setInterval(() => {
      cloudPollTick();
    }, 5000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) cloudPollTick();
    });
  }

  async function cloudPollTick() {
    if (!isCloud() || cloudPollBusy || document.hidden || !state.user || state.guestDemo) return;
    cloudPollBusy = true;
    try {
      if (state.screen === 'app' && state.activeBook) await pollActiveBook();
      else if (state.screen === 'books') await pollBooksList();
    } catch {
      /* transient network problems: try again on the next tick */
    } finally {
      cloudPollBusy = false;
    }
  }

  async function leaveRemovedBook() {
    closePopover({ runCancel: false });
    closeModal();
    closeMobileSheets();
    hideTooltip();
    state.activeBook = null;
    resetSaveTracking();
    applyReadOnlyUi();
    await goBooks();
  }

  async function pollActiveBook() {
    const book = state.activeBook;
    if (!book || isLocalDemo()) return;
    if (saveInFlight || saveTimer || dataVersion !== savedVersion) return;
    if (state.saveStatus !== 'saved' && state.saveStatus !== 'readonly') return;
    if (state.ui.renaming || popover || !$('#modal-root').hidden) return;
    const active = document.activeElement;
    if (active instanceof Element && active.matches('#screen-app input, #screen-app textarea, #screen-app select')) return;

    let remote;
    try {
      remote = await cloud().bookVersion(book.id);
    } catch (err) {
      if (err.status === 403 || err.status === 404) {
        showToast('You no longer have access to this book.');
        await leaveRemovedBook();
      }
      return;
    }
    if (state.activeBook !== book) return;
    if (!remote) {
      showToast('You no longer have access to this book.');
      await leaveRemovedBook();
      return;
    }
    if (remote.version === book.version) return;

    const data = await cloud().getBook(book.id, state.user);
    if (state.activeBook !== book) return;
    // Someone else saved while this copy was open and idle: swap in the fresh state.
    clearUndoForBook(book.id);
    book.name = data.name;
    book.state = normalizeBookState(data.state, state.user);
    book.version = data.version;
    book.updatedAt = data.updatedAt;
    book.updatedBy = data.updatedBy || '';
    book.updatedByUsername = data.updatedByUsername || '';
    book.role = data.role;
    if (!getProject(state.ui.activeProjectId)) state.ui.activeProjectId = getProjects()[0]?.id || null;
    if (state.ui.ganttSelected.length && !state.ui.ganttSelected.some((id) => getProject(id))) state.ui.ganttSelected = [];
    resetSaveTracking();
    applyReadOnlyUi();
    closePopover({ runCancel: false });
    closeMobileSheets();
    hideTooltip();
    renderTabs();
    renderEditor();
    renderGantt({ preserveScroll: true });
    updateSaveChip();
    const who = remote.updatedByUsername && remote.updatedByUsername !== state.user.username ? ` by ${remote.updatedByUsername}` : '';
    showToast(`Book updated${who}.`);
  }

  async function pollBooksList() {
    if (!$('#modal-root').hidden || state.authBusy) return;
    const now = Date.now();
    if (now - cloudBooksPollAt < 12000) return;
    cloudBooksPollAt = now;
    let next;
    try {
      next = await cloud().listBooks(state.user);
    } catch {
      return;
    }
    if (state.screen !== 'books' || !$('#modal-root').hidden) return;
    if (JSON.stringify(next) === JSON.stringify(state.books)) return;
    state.books = next;
    renderBooks();
  }

  /* ---- Share modal (owner only) ---- */

  function findBookForModal(bookId) {
    return state.books.find((b) => b.id === bookId) || (state.activeBook && state.activeBook.id === bookId ? state.activeBook : null);
  }

  async function openShareModal(bookId) {
    closePopover({ runCancel: false });
    closeTabMenu();
    hideTooltip();
    const id = bookId || state.activeBook?.id;
    const book = findBookForModal(id);
    if (!isCloud() || !book) return;
    if (book.role && book.role !== 'owner') {
      showToast('Only the owner can manage sharing.');
      return;
    }
    if (state.activeBook && state.activeBook.id === id) await saveAllNow();
    shareState = {
      bookId: id,
      name: book.name,
      ownerUsername: book.ownerUsername || state.user.username,
      ownerEmail: book.ownerEmail || '',
      ownerDisplayName: book.ownerDisplayName || '',
      members: [],
      loading: true,
      error: '',
      busy: false,
    };
    renderShareModal();
    try {
      const members = await cloud().listMembers(id);
      if (!shareState || shareState.bookId !== id) return;
      shareState.members = members;
      shareState.loading = false;
    } catch (err) {
      if (!shareState || shareState.bookId !== id) return;
      shareState.loading = false;
      shareState.error = err.message || 'Could not load the access list.';
    }
    if (shareState && shareState.bookId === id) renderShareModal();
  }

  function renderShareModal() {
    if (!shareState) return;
    const s = shareState;
    const dis = s.busy ? 'disabled' : '';
    // Keep a half-typed email/ID and keyboard focus across list re-renders (e.g. when members finish loading).
    const prevInput = $('#share-add-id');
    const draft = prevInput ? prevInput.value : '';
    const keepFocus = !!prevInput && document.activeElement === prevInput;
    const shareLink = canonicalBookUrl(s.bookId);
    const ownerMeta = [s.ownerDisplayName && s.ownerDisplayName !== s.ownerUsername ? s.ownerDisplayName : '', s.ownerEmail].filter(Boolean).join(' · ') || 'Book owner';
    const ownerRow = `<div class="share-row is-owner">
      <div class="share-who"><span class="share-avatar" aria-hidden="true">${esc((s.ownerUsername || '?').slice(0, 1).toUpperCase())}</span><span class="share-id"><b>${esc(s.ownerUsername)}</b><small>${esc(ownerMeta)}</small></span></div>
      <span class="share-role-tag is-owner">OWNER</span>
    </div>`;
    let listHTML;
    if (s.loading) {
      listHTML = `<div class="share-empty">LOADING ACCESS LIST…</div>`;
    } else if (s.error) {
      listHTML = `<div class="share-empty is-error">${esc(s.error)}</div>`;
    } else if (!s.members.length) {
      listHTML = `<div class="share-empty">Only you can open this book. Add an account below to share it.</div>`;
    } else {
      listHTML = s.members
        .map((m) => {
          if (m.pending) {
            return `<div class="share-row is-pending">
              <div class="share-who"><span class="share-avatar" aria-hidden="true">@</span><span class="share-id"><b>${esc(m.email)}</b><small>Invite pending · access starts after their first sign-in</small></span></div>
              <div class="share-row-tools">
                <select class="share-role-select" data-share-role="${escAttr(m.email)}" data-share-pending="1" aria-label="Role for ${escAttr(m.email)}" ${dis}>
                  <option value="editor" ${m.role === 'editor' ? 'selected' : ''}>EDITOR</option>
                  <option value="viewer" ${m.role === 'viewer' ? 'selected' : ''}>VIEWER</option>
                </select>
                <button type="button" class="share-remove" data-action="share-remove" data-user-id="" data-email="${escAttr(m.email)}" data-username="${escAttr(m.email)}" aria-label="Remove invite for ${escAttr(m.email)}" title="Remove invite" ${dis}>×</button>
              </div>
            </div>`;
          }
          const meta = [m.displayName && m.displayName !== m.username ? m.displayName : '', m.email].filter(Boolean).join(' · ') || 'No email';
          return `<div class="share-row">
            <div class="share-who"><span class="share-avatar" aria-hidden="true">${esc((m.username || '?').slice(0, 1).toUpperCase())}</span><span class="share-id"><b>${esc(m.username)}</b><small>${esc(meta)}</small></span></div>
            <div class="share-row-tools">
              <select class="share-role-select" data-share-role="${escAttr(m.userId)}" aria-label="Role for ${escAttr(m.username)}" ${dis}>
                <option value="editor" ${m.role === 'editor' ? 'selected' : ''}>EDITOR</option>
                <option value="viewer" ${m.role === 'viewer' ? 'selected' : ''}>VIEWER</option>
              </select>
              <button type="button" class="share-remove" data-action="share-remove" data-user-id="${escAttr(m.userId)}" data-username="${escAttr(m.username)}" aria-label="Remove ${escAttr(m.username)} from this book" title="Remove access" ${dis}>×</button>
            </div>
          </div>`;
        })
        .join('');
    }
    openModal(
      `<div class="modal-backdrop" data-backdrop>
        <div class="modal modal-share" role="dialog" aria-modal="true" aria-labelledby="share-title">
          <div class="modal-bar"><span>SHARE / ${esc(s.name.toUpperCase())}</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
          <div class="modal-body">
            <p class="modal-kicker">BOOK ACCESS</p>
            <h2 id="share-title">Share “${esc(s.name)}”.</h2>
            <p class="modal-copy">Editors can change schedules, dates and columns. Viewers can open the book and read it, but not edit it. Only the owner and the emails given access below can open this book — including through its link. Add people by email or account ID; if the email hasn't signed in yet, access starts automatically after their first sign-in with that email. Only the owner can manage access or delete the book.</p>
            <div class="share-link-box">
              <div class="share-link-head"><span>BOOK LINK</span><span>EMAILS WITH ACCESS ONLY</span></div>
              <div class="share-link-row">
                <input id="share-link-input" type="text" readonly value="${escAttr(shareLink)}" aria-label="Book link" spellcheck="false">
                <button type="button" class="btn btn-solid share-link-copy" data-action="copy-book-link" data-book-id="${escAttr(s.bookId)}">COPY LINK</button>
              </div>
            </div>
            <div class="share-list">${ownerRow}${listHTML}</div>
            <form id="share-add-form" class="share-add" novalidate>
              <div class="share-add-row">
                <input id="share-add-id" name="identifier" type="text" placeholder="Account ID or email" maxlength="120" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Account ID or email" value="${escAttr(draft)}" data-autofocus ${dis}>
                <select id="share-add-role" name="role" aria-label="Role for the new collaborator" ${dis}>
                  <option value="editor">EDITOR</option>
                  <option value="viewer">VIEWER</option>
                </select>
                <button type="submit" class="btn btn-solid share-add-btn" id="share-add-submit" ${dis}>ADD →</button>
              </div>
              <div id="share-add-error" class="form-error" role="alert" hidden></div>
            </form>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" data-action="modal-close">DONE</button>
            </div>
          </div>
        </div>
      </div>`,
      'share'
    );
    if (prevInput) {
      requestAnimationFrame(() => {
        const inp = $('#share-add-id');
        if (!inp) return;
        const active = document.activeElement;
        if (keepFocus || active === document.body || !active) {
          inp.focus();
          const len = inp.value.length;
          try {
            inp.setSelectionRange(len, len);
          } catch {
            /* ignore */
          }
        }
      });
    }
  }

  async function handleShareAddSubmit() {
    if (!shareState || shareState.busy) return;
    const input = $('#share-add-id');
    const roleEl = $('#share-add-role');
    const errEl = $('#share-add-error');
    const btn = $('#share-add-submit');
    const identifier = input ? input.value.trim() : '';
    const role = roleEl && roleEl.value === 'viewer' ? 'viewer' : 'editor';
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    if (!identifier) {
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = 'Enter the account ID or email of the person you want to add.';
      }
      if (input) input.focus();
      return;
    }
    const id = shareState.bookId;
    shareState.busy = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'ADDING…';
    }
    try {
      const result = await cloud().shareBook(id, identifier, role);
      const members = await cloud().listMembers(id);
      if (!shareState || shareState.bookId !== id) return;
      shareState.members = members;
      shareState.busy = false;
      const oldInput = $('#share-add-id');
      if (oldInput) oldInput.value = ''; // clear the accepted address in the draft we carry across re-render
      renderShareModal();
      const nextInput = $('#share-add-id');
      if (nextInput) nextInput.focus();
      showToast(
        result && result.pending
          ? `Invite saved for ${identifier} — access starts after their first sign-in.`
          : `Shared with ${identifier} as ${role}.`
      );
    } catch (err) {
      if (!shareState) return;
      shareState.busy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'ADD →';
      }
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = err.message || 'Could not share the book.';
      }
    }
  }

  async function handleShareRoleChange(select) {
    if (!shareState || shareState.busy) return;
    const key = select.dataset.shareRole;
    const pending = select.dataset.sharePending === '1';
    const member = shareState.members.find((m) => (m.pending ? pending && m.email === key : !pending && m.userId === key));
    if (!member) return;
    const nextRole = select.value === 'viewer' ? 'viewer' : 'editor';
    const prevRole = member.role;
    if (nextRole === prevRole) return;
    shareState.busy = true;
    select.disabled = true;
    try {
      await cloud().shareBook(shareState.bookId, pending ? member.email : member.username, nextRole);
      member.role = nextRole;
      const who = member.username || member.email;
      showToast(`${who} is now ${nextRole === 'viewer' ? 'a viewer' : 'an editor'}.`);
    } catch (err) {
      select.value = prevRole;
      showToast(err.message || 'Could not change the role.');
    } finally {
      if (shareState) shareState.busy = false;
      if (select.isConnected) select.disabled = false;
    }
  }

  async function removeShareMember(userId, username, email) {
    if (!shareState || shareState.busy || (!userId && !email)) return;
    const id = shareState.bookId;
    shareState.busy = true;
    try {
      if (email) await cloud().unshareInvite(id, email);
      else await cloud().unshareBook(id, userId);
      const members = await cloud().listMembers(id);
      if (!shareState || shareState.bookId !== id) return;
      shareState.members = members;
      shareState.busy = false;
      renderShareModal();
      showToast(username ? `Removed ${username}.` : 'Access removed.');
    } catch (err) {
      shareState.busy = false;
      showToast(err.message || 'Could not remove access.');
    }
  }

  /* ---- Admin: issued ID + password accounts ---- */

  async function openAdminModal() {
    if (!isCloud() || state.user?.role !== 'admin') return;
    closePopover({ runCancel: false });
    closeTabMenu();
    hideTooltip();
    adminState = { users: [], loading: true, error: '', busy: false, resetFor: '', confirmDelete: '', idDomain: 'users.spt.local' };
    renderAdminModal();
    try {
      const [users, settings] = await Promise.all([cloud().listProfiles(), cloud().getSettings().catch(() => null)]);
      if (!adminState) return;
      adminState.users = users;
      if (settings && settings.id_email_domain) adminState.idDomain = String(settings.id_email_domain).toLowerCase();
      adminState.loading = false;
    } catch (err) {
      if (!adminState) return;
      adminState.loading = false;
      adminState.error = err.message || 'Could not load accounts.';
    }
    if (adminState) renderAdminModal();
  }

  function adminNotice(message) {
    const el = $('#admin-notice');
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  function renderAdminModal() {
    if (!adminState) return;
    const s = adminState;
    const dis = s.busy ? 'disabled' : '';
    let listHTML;
    if (s.loading) {
      listHTML = `<div class="share-empty">LOADING ACCOUNTS…</div>`;
    } else if (s.error) {
      listHTML = `<div class="share-empty is-error">${esc(s.error)}</div>`;
    } else {
      listHTML = s.users
        .map((u) => {
          const self = u.id === state.user.id;
          const issued = s.idDomain && u.email && u.email.toLowerCase().endsWith(`@${s.idDomain}`);
          const kind = issued ? 'ID ACCOUNT' : 'GOOGLE / EMAIL';
          const resetRow =
            s.resetFor === u.id
              ? `<div class="admin-inline-row">
                  <input id="admin-reset-pass" type="password" placeholder="New password (6+ characters)" maxlength="200" autocomplete="new-password" aria-label="New password for ${escAttr(u.username)}" data-autofocus>
                  <button type="button" class="btn-mini btn-dark" data-action="admin-reset-save" data-user-id="${escAttr(u.id)}" ${dis}>SAVE PASSWORD</button>
                  <button type="button" class="btn-mini" data-action="admin-reset-cancel" ${dis}>CANCEL</button>
                </div>`
              : '';
          const confirmRow =
            s.confirmDelete === u.id
              ? `<div class="admin-inline-row is-danger">
                  <span class="admin-inline-text">Delete <b>${esc(u.username)}</b> and every book they own? This cannot be undone.</span>
                  <button type="button" class="btn-mini admin-danger-btn" data-action="admin-delete-confirm" data-user-id="${escAttr(u.id)}" ${dis}>DELETE ACCOUNT</button>
                  <button type="button" class="btn-mini" data-action="admin-delete-cancel" ${dis}>CANCEL</button>
                </div>`
              : '';
          const actions = self
            ? `<span class="admin-tag is-self">YOU</span>`
            : `<button type="button" class="btn-mini" data-action="admin-reset-start" data-user-id="${escAttr(u.id)}" ${dis}>RESET PASSWORD</button>
               <button type="button" class="btn-mini" data-action="admin-role-toggle" data-user-id="${escAttr(u.id)}" data-role="${u.role === 'admin' ? 'member' : 'admin'}" ${dis}>${u.role === 'admin' ? 'MAKE MEMBER' : 'MAKE ADMIN'}</button>
               <button type="button" class="btn-mini admin-danger-btn" data-action="admin-delete-prompt" data-user-id="${escAttr(u.id)}" ${dis}>DELETE</button>`;
          return `<div class="admin-user">
            <div class="admin-user-main">
              <span class="share-avatar" aria-hidden="true">${esc((u.username || '?').slice(0, 1).toUpperCase())}</span>
              <span class="admin-user-id"><span class="admin-user-line"><b>${esc(u.username)}</b><span class="admin-tag ${u.role === 'admin' ? 'is-admin' : ''}">${esc(u.role.toUpperCase())}</span><span class="admin-tag">${kind}</span></span><small>${esc(u.displayName && u.displayName !== u.username ? `${u.displayName} · ` : '')}${esc(u.email || 'No email')} · joined ${esc(fmtDateShort((u.createdAt || '').slice(0, 10)) || '—')}</small></span>
            </div>
            <div class="admin-user-actions">${actions}</div>
            ${resetRow}${confirmRow}
          </div>`;
        })
        .join('');
    }
    openModal(
      `<div class="modal-backdrop" data-backdrop>
        <div class="modal modal-admin" role="dialog" aria-modal="true" aria-labelledby="admin-title">
          <div class="modal-bar"><span>ACCOUNTS / WORKSPACE USERS</span><button type="button" class="modal-close" data-action="modal-close" aria-label="Close">×</button></div>
          <div class="modal-body">
            <p class="modal-kicker">ID + PASSWORD ACCOUNTS</p>
            <h2 id="admin-title">Manage accounts.</h2>
            <p class="modal-copy">People with institution Google accounts can sign in with Google. Create an account here to give someone an <strong>ID and password</strong> instead — no email is sent; share the ID and password with them yourself. Book access is managed per book with <strong>SHARE</strong>.</p>
            <form id="admin-create-form" class="admin-create" novalidate>
              <div class="admin-create-grid">
                <label class="field"><span class="field-label">ID</span><input id="admin-new-id" name="username" type="text" maxlength="24" placeholder="e.g. ali" autocomplete="off" autocapitalize="none" spellcheck="false" required></label>
                <label class="field"><span class="field-label">DISPLAY NAME (OPTIONAL)</span><input id="admin-new-name" name="displayName" type="text" maxlength="80" placeholder="e.g. Ali Raza" autocomplete="off" spellcheck="false"></label>
                <label class="field"><span class="field-label">PASSWORD</span><input id="admin-new-pass" name="password" type="password" maxlength="200" placeholder="Minimum 6 characters" autocomplete="new-password" required></label>
                <label class="field"><span class="field-label">ROLE</span><select id="admin-new-role" name="role"><option value="member">MEMBER</option><option value="admin">ADMIN</option></select></label>
              </div>
              <div id="admin-create-error" class="form-error" role="alert" hidden></div>
              <div class="admin-create-actions"><button type="submit" class="btn btn-solid" id="admin-create-submit" ${dis}><span aria-hidden="true">+</span> CREATE USER</button></div>
            </form>
            <div class="admin-list-head"><span>ACCOUNTS</span><span>${s.loading ? '…' : `${s.users.length}`}</span></div>
            <div id="admin-notice" class="form-error" role="alert" hidden></div>
            <div class="admin-list">${listHTML}</div>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" data-action="modal-close">DONE</button>
            </div>
          </div>
        </div>
      </div>`,
      'admin'
    );
  }

  async function handleAdminCreateSubmit() {
    if (!adminState || adminState.busy) return;
    const idEl = $('#admin-new-id');
    const nameEl = $('#admin-new-name');
    const passEl = $('#admin-new-pass');
    const roleEl = $('#admin-new-role');
    const errEl = $('#admin-create-error');
    const btn = $('#admin-create-submit');
    const username = idEl ? idEl.value.trim() : '';
    const password = passEl ? passEl.value : '';
    const displayName = nameEl ? nameEl.value.trim() : '';
    const role = roleEl && roleEl.value === 'admin' ? 'admin' : 'member';
    const showErr = (message) => {
      if (!errEl) return;
      errEl.hidden = false;
      errEl.textContent = message;
    };
    if (errEl) errEl.hidden = true;
    if (!/^[A-Za-z0-9_.-]{3,24}$/.test(username)) {
      showErr('ID must be 3–24 characters: letters, numbers, dot, dash or underscore.');
      if (idEl) idEl.focus();
      return;
    }
    if (password.length < 6) {
      showErr('Password must be at least 6 characters.');
      if (passEl) passEl.focus();
      return;
    }
    adminState.busy = true;
    if (btn) btn.disabled = true;
    try {
      await cloud().admin('create', { username, password, displayName, role });
      const users = await cloud().listProfiles();
      if (!adminState) return;
      adminState.users = users;
      adminState.busy = false;
      renderAdminModal();
      showToast(`Account “${username}” created.`);
    } catch (err) {
      if (!adminState) return;
      adminState.busy = false;
      if (btn) btn.disabled = false;
      showErr(err.message || 'Could not create the account.');
    }
  }

  async function adminAction(kind, userId, payload, button) {
    if (!adminState || adminState.busy || !userId) return;
    adminState.busy = true;
    if (button) button.disabled = true;
    adminNotice('');
    try {
      if (kind === 'reset-password') {
        await cloud().admin('reset-password', { userId, password: payload.password });
        if (!adminState) return;
        adminState.busy = false;
        adminState.resetFor = '';
        renderAdminModal();
        showToast('Password updated.');
      } else if (kind === 'set-role') {
        await cloud().admin('set-role', { userId, role: payload.role });
        const user = adminState.users.find((u) => u.id === userId);
        if (user) user.role = payload.role;
        adminState.busy = false;
        renderAdminModal();
        showToast(user ? `${user.username} is now ${payload.role === 'admin' ? 'an admin' : 'a member'}.` : 'Role updated.');
      } else if (kind === 'delete') {
        const user = adminState.users.find((u) => u.id === userId);
        await cloud().admin('delete', { userId });
        if (!adminState) return;
        adminState.users = adminState.users.filter((u) => u.id !== userId);
        adminState.busy = false;
        adminState.confirmDelete = '';
        renderAdminModal();
        showToast(user ? `Account “${user.username}” deleted.` : 'Account deleted.');
      }
    } catch (err) {
      if (!adminState) return;
      adminState.busy = false;
      if (button && button.isConnected) button.disabled = false;
      adminNotice(err.message || 'Could not update the account.');
    }
  }

  /* ======================================================================
     SEARCH MENU (Ctrl+K) — library + active book
     ====================================================================== */

  function openSearchMenu() {
    if (!state.user && !state.guestDemo) return;
    let scope = '';
    if (state.screen === 'app' && state.activeBook) scope = 'editor';
    else if (state.screen === 'books') scope = 'books';
    if (!scope) return;
    closePopover({ runCancel: false });
    closeTabMenu();
    closeMobileSheets();
    hideTooltip();
    searchState = { scope, query: '', active: 0, items: [] };
    const placeholder = scope === 'books' ? 'Search books…' : 'Search projects and tasks in this book…';
    openModal(
      `<div class="modal-backdrop search-backdrop" data-backdrop>
        <div class="search-box" role="dialog" aria-modal="true" aria-label="Search">
          <div class="search-top">
            <span class="search-top-icon" aria-hidden="true">${searchIconSvg()}</span>
            <input id="search-input" type="text" placeholder="${escAttr(placeholder)}" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="${escAttr(placeholder)}" data-autofocus>
            <button type="button" class="search-close" data-action="modal-close" aria-label="Close search">ESC</button>
          </div>
          <div id="search-results" class="search-results" role="listbox" aria-label="Search results"></div>
          <div class="search-foot"><span>↑↓ NAVIGATE</span><span>ENTER OPEN</span><span>ESC CLOSE</span></div>
        </div>
      </div>`,
      'search'
    );
    updateSearchResults();
  }

  function computeSearchResults() {
    if (!searchState) return [];
    const query = searchState.query.trim().toLowerCase();
    const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
    const matches = (hay) => tokens.every((tok) => hay.includes(tok));

    if (searchState.scope === 'books') {
      const books = Array.isArray(state.books) ? state.books : [];
      const list = books.filter((b) =>
        matches(`${b.name || ''} ${b.ownerUsername || ''} ${b.role || ''} ${b.id || ''}`.toLowerCase())
      );
      if (query) {
        list.sort((a, b) => {
          const an = String(a.name || '').toLowerCase();
          const bn = String(b.name || '').toLowerCase();
          const as = an.startsWith(query) ? 0 : an.includes(query) ? 1 : 2;
          const bs = bn.startsWith(query) ? 0 : bn.includes(query) ? 1 : 2;
          return as - bs;
        });
      }
      return list.map((book) => ({
        kind: 'book',
        bookId: book.id,
        title: book.name,
        meta: [
          `${book.projectCount || 0} PROJECT${book.projectCount === 1 ? '' : 'S'}`,
          `${book.workCount || 0} TASK${book.workCount === 1 ? '' : 'S'}`,
          book.role ? book.role.toUpperCase() : '',
          book.ownerUsername ? `OWNER ${book.ownerUsername}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        colors: Array.isArray(book.colors) ? book.colors.slice(0, 3) : [],
      }));
    }

    const projects = getProjects();
    const out = [];
    for (const p of projects) {
      if (!matches(String(p.name || '').toLowerCase())) continue;
      const taskCount = countProjectWorks(p);
      out.push({
        kind: 'project',
        projectId: p.id,
        title: p.name,
        meta: `PROJECT TAB · ${p.rows.length} ROW${p.rows.length === 1 ? '' : 'S'} · ${taskCount} TASK${taskCount === 1 ? '' : 'S'}`,
        color: p.color,
      });
    }

    const tasks = [];
    for (const p of projects) {
      for (const row of p.rows || []) {
        const dateOk = isValidDate(row.date);
        const dateText = dateOk ? `${fmtDateShort(row.date)} ${weekdayShort(row.date)}` : 'No date';
        for (const col of p.columns || []) {
          const cell = row.cells?.[col.id];
          const value = (cell?.value || '').trim();
          if (!value) continue;
          const done = cell?.done === true;
          const hay = `${p.name} ${col.name} ${value} ${dateOk ? row.date : ''} ${dateText} ${done ? 'done' : ''}`.toLowerCase();
          if (!matches(hay)) continue;
          tasks.push({
            kind: 'task',
            projectId: p.id,
            rowId: row.id,
            colId: col.id,
            projectName: p.name,
            colName: col.name,
            value,
            dateText,
            done,
            color: col.color || COLUMN_ORDER[0],
          });
        }
      }
    }
    if (query) {
      tasks.sort((a, b) => {
        const av = a.value.toLowerCase();
        const bv = b.value.toLowerCase();
        const as = av.startsWith(query) ? 0 : av.includes(query) ? 1 : 2;
        const bs = bv.startsWith(query) ? 0 : bv.includes(query) ? 1 : 2;
        return as - bs;
      });
    }
    for (const item of tasks.slice(0, 80)) out.push(item);
    return out;
  }

  function searchResultHTML(item, index) {
    const active = index === (searchState?.active || 0);
    if (item.kind === 'book') {
      const dots = (item.colors.length ? item.colors : ['#8a94a4'])
        .map((hex) => `<i style="background:${rgba(safeHex(hex, '#8a94a4', true), 0.72)}"></i>`)
        .join('');
      return `<button type="button" class="search-result ${active ? 'is-active' : ''}" role="option" aria-selected="${active}" data-action="search-pick" data-index="${index}">
        <span class="search-swatch-book" aria-hidden="true">${dots}</span>
        <span class="search-result-main"><span class="search-result-title">${esc(item.title)}</span><span class="search-result-meta">${esc(item.meta)}</span></span>
        <span class="search-kind">BOOK</span>
      </button>`;
    }
    if (item.kind === 'project') {
      return `<button type="button" class="search-result ${active ? 'is-active' : ''}" role="option" aria-selected="${active}" data-action="search-pick" data-index="${index}">
        <span class="search-swatch" style="background:${rgba(safeHex(item.color, '#8a94a4', true), 0.8)}" aria-hidden="true"></span>
        <span class="search-result-main"><span class="search-result-title">${esc(item.title)}</span><span class="search-result-meta">${esc(item.meta)}</span></span>
        <span class="search-kind">TAB</span>
      </button>`;
    }
    return `<button type="button" class="search-result ${active ? 'is-active' : ''}" role="option" aria-selected="${active}" data-action="search-pick" data-index="${index}">
      <span class="search-swatch" style="background:${rgba(safeHex(item.color, '#8a94a4', true), 0.8)}" aria-hidden="true"></span>
      <span class="search-result-main"><span class="search-result-title ${item.done ? 'is-done' : ''}">${item.done ? '<span class="search-done-mark" aria-hidden="true">✓</span>' : ''}${esc(item.value)}</span><span class="search-result-meta">${esc(item.projectName)} · ${esc(item.colName)} · ${esc(item.dateText)}${item.done ? ' · DONE' : ''}</span></span>
      <span class="search-kind">TASK</span>
    </button>`;
  }

  function updateSearchResults() {
    const box = $('#search-results');
    if (!box || !searchState) return;
    searchState.items = computeSearchResults();
    if (!searchState.items.length) searchState.active = 0;
    else searchState.active = clamp(Number(searchState.active) || 0, 0, searchState.items.length - 1);
    if (!searchState.items.length) {
      const q = searchState.query.trim();
      const noun = searchState.scope === 'books' ? 'books' : 'projects or tasks';
      box.innerHTML = `<div class="search-empty">No ${noun} match “${esc(q)}”.</div>`;
      return;
    }
    box.innerHTML = searchState.items.map((item, i) => searchResultHTML(item, i)).join('');
  }

  function updateSearchQuery(value) {
    if (!searchState) return;
    searchState.query = String(value || '');
    searchState.active = 0;
    updateSearchResults();
    const box = $('#search-results');
    if (box) box.scrollTop = 0;
  }

  function moveSearchActive(delta) {
    if (!searchState || !searchState.items.length) return;
    const n = searchState.items.length;
    searchState.active = (searchState.active + delta + n) % n;
    $$('#search-results .search-result').forEach((el, i) => {
      const on = i === searchState.active;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-selected', String(on));
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function pickSearchResult(index) {
    if (!searchState) return;
    const item = searchState.items[Number(index) || 0];
    if (!item) return;
    const scope = searchState.scope;
    if (scope === 'books' || item.kind === 'book') {
      closeModal();
      openBook(item.bookId);
      return;
    }
    closeModal();
    if (item.kind === 'project') {
      state.ui.selectedCell = null;
      if (state.ui.activeProjectId === item.projectId) {
        const p = activeProject();
        if (p) renderEditor({ resetScroll: true });
      } else {
        setActiveProject(item.projectId);
      }
      return;
    }
    if (item.kind === 'task') {
      if (state.ui.activeProjectId !== item.projectId) {
        setActiveProject(item.projectId);
      } else {
        closePopover({ runCancel: false });
        closeTabMenu();
      }
      const p = activeProject();
      if (!p || p.id !== item.projectId) return;
      const row = getRow(p, item.rowId);
      const col = getColumn(p, item.colId);
      if (!row || !col) return;
      selectCell('work', item.rowId, item.colId, { scroll: true });
      highlightWorkFromEditor(item.rowId, item.colId, { scrollBar: true });
    }
  }

  /* ======================================================================
     ACTION HANDLERS
     ====================================================================== */

  const EDIT_ONLY_ACTIONS = new Set([
    'add-project',
    'tab-close',
    'confirm-remove-project',
    'pick-color',
    'col-menu-open',
    'add-column',
    'row-add',
    'row-add-below',
    'row-delete',
    'col-delete',
    'confirm-delete-row',
    'confirm-delete-column',
    'date-open',
    'end-date-open',
    'dp-pick',
    'dp-today',
    'dp-clear',
    'reschedule-apply',
    'pred-add-open',
    'pred-manage-open',
    'pred-add-selected',
    'pred-remove',
  ]);

  function handleAction(action, el) {
    if (isReadOnly() && EDIT_ONLY_ACTIONS.has(action) && !ensureCanEdit()) return;
    switch (action) {
      case 'auth-google':
        handleGoogleSignIn();
        break;
      case 'open-demo':
        openPublicDemo();
        break;
      case 'exit-demo':
        exitGuestDemo();
        break;
      case 'toggle-theme':
        toggleTheme();
        break;
      case 'open-search':
        openSearchMenu();
        break;
      case 'search-pick':
        pickSearchResult(Number(el.dataset.index));
        break;
      case 'logout':
        doLogout();
        break;
      case 'go-books':
        goBooks();
        break;
      case 'new-book':
        openNewBookModal();
        break;
      case 'delete-book-prompt':
        openDeleteBookModal(el.dataset.bookId);
        break;
      case 'share-book':
        openShareModal(el.dataset.bookId || '');
        break;
      case 'share-remove':
        removeShareMember(el.dataset.userId, el.dataset.username || '', el.dataset.email || '');
        break;
      case 'copy-book-link':
        copyBookLink(el.dataset.bookId || '');
        break;
      case 'copy-book-link-modal':
        copyBookLink(el.dataset.bookId || '');
        break;
      case 'open-shortcuts':
        openShortcutsModal();
        break;
      case 'denied-books':
        leaveDeniedToBooks();
        break;
      case 'denied-switch-account':
        doLogout({ keepBook: true });
        break;
      case 'open-admin':
        openAdminModal();
        break;
      case 'admin-reset-start':
        if (adminState) {
          adminState.resetFor = el.dataset.userId || '';
          adminState.confirmDelete = '';
          renderAdminModal();
        }
        break;
      case 'admin-reset-cancel':
        if (adminState) {
          adminState.resetFor = '';
          renderAdminModal();
        }
        break;
      case 'admin-reset-save': {
        if (!adminState || adminState.busy) break;
        const passEl = $('#admin-reset-pass');
        const password = passEl ? passEl.value : '';
        if (password.length < 6) {
          adminNotice('Password must be at least 6 characters.');
          if (passEl) passEl.focus();
          break;
        }
        adminAction('reset-password', el.dataset.userId, { password }, el);
        break;
      }
      case 'admin-role-toggle':
        adminAction('set-role', el.dataset.userId, { role: el.dataset.role === 'admin' ? 'admin' : 'member' }, el);
        break;
      case 'admin-delete-prompt':
        if (adminState) {
          adminState.confirmDelete = el.dataset.userId || '';
          adminState.resetFor = '';
          adminNotice('');
          renderAdminModal();
        }
        break;
      case 'admin-delete-cancel':
        if (adminState) {
          adminState.confirmDelete = '';
          renderAdminModal();
        }
        break;
      case 'admin-delete-confirm':
        adminAction('delete', el.dataset.userId, {}, el);
        break;
      case 'modal-close':
        closeModal();
        break;
      case 'confirm-delete-book':
        confirmDeleteBook(el);
        break;
      case 'add-project':
        addProject();
        break;
      case 'tab-close':
        openRemoveProjectModal(el.dataset.projectId);
        break;
      case 'confirm-remove-project':
        closeModal();
        removeProjectById(el.dataset.projectId);
        break;
      case 'open-removal-log':
        openRemovalDrawer();
        break;
      case 'tab-menu-open': {
        const id = el.dataset.projectId;
        const p = getProject(id);
        if (!p) break;
        // Keep the active editor tab alone; the menu only edits the clicked project.
        toggleItemMenu('tab', id, null, el);
        break;
      }
      case 'pick-color':
        pickColor(el.dataset.kind, el.dataset.targetId, el.dataset.colId, el.dataset.hex);
        break;
      case 'item-history-toggle': {
        if (!popover || popover.type !== 'itemmenu') break;
        popover.historyOpen = !popover.historyOpen;
        rerenderPopoverPreservingScroll();
        break;
      }
      case 'col-menu-open': {
        const colId = el.dataset.colId;
        const p = activeProject();
        if (!p) break;
        toggleItemMenu('column', p.id, colId, el);
        break;
      }
      case 'add-column':
        addColumn();
        break;
      case 'row-add':
        addRow(true);
        break;
      case 'row-add-below':
        addRowBelowRow(el.dataset.rowId || '');
        break;
      case 'row-delete':
        requestDeleteRow(el.dataset.rowId);
        break;
      case 'col-delete':
        requestDeleteColumn(el.dataset.colId);
        break;
      case 'confirm-delete-row':
        closeModal();
        deleteRowById(el.dataset.rowId);
        break;
      case 'confirm-delete-column':
        closeModal();
        deleteColumnById(el.dataset.colId);
        break;
      case 'date-open':
        toggleDatePicker(el.dataset.rowId, el.closest('.date-cell') || el);
        break;
      case 'end-date-open':
        toggleDatePicker(el.dataset.rowId, el.closest('.ends-cell') || el, { endColId: el.dataset.colId });
        break;
      case 'popover-close':
        closePopover();
        break;
      case 'dp-prev':
      case 'dp-next': {
        if (!popover || popover.type !== 'datepicker') break;
        let y = popover.viewY;
        let m = popover.viewM + (action === 'dp-next' ? 1 : -1);
        if (m < 1) {
          m = 12;
          y -= 1;
        } else if (m > 12) {
          m = 1;
          y += 1;
        }
        popover.viewY = y;
        popover.viewM = m;
        renderPopover();
        break;
      }
      case 'dp-pick': {
        if (!popover || popover.type !== 'datepicker') break;
        const { rowId, endColId } = popover;
        const anchor = popover.anchorEl;
        const date = el.dataset.date;
        closePopover({ runCancel: false });
        if (endColId) requestEndDateChange(rowId, endColId, date);
        else requestDateChange(rowId, date, anchor);
        break;
      }
      case 'dp-today': {
        if (!popover || popover.type !== 'datepicker') break;
        const { rowId, endColId } = popover;
        const anchor = popover.anchorEl;
        closePopover({ runCancel: false });
        if (endColId) requestEndDateChange(rowId, endColId, todayLocal());
        else requestDateChange(rowId, todayLocal(), anchor);
        break;
      }
      case 'dp-clear': {
        if (!popover || popover.type !== 'datepicker') break;
        const { rowId, endColId } = popover;
        const anchor = popover.anchorEl;
        closePopover({ runCancel: false });
        if (endColId) requestEndDateChange(rowId, endColId, '');
        else requestDateChange(rowId, '', anchor);
        break;
      }
      case 'reschedule-apply':
        if (popover && popover.type === 'reschedule') applyReschedule(popover, el.dataset.scope);
        break;
      case 'reschedule-cancel':
        closePopover();
        break;
      case 'cell-menu':
        selectCell('work', el.dataset.rowId, el.dataset.colId, { scroll: false });
        togglePredecessorPanel(el.dataset.rowId, el.dataset.colId, el);
        break;
      case 'pred-manage-open':
      case 'pred-add-open': {
        if (!popover || popover.type !== 'predecessor') break;
        const { rowId, colId, anchorEl } = popover;
        openPredecessorManager(rowId, colId, anchorEl);
        break;
      }
      case 'pred-add-cancel':
        if (!popover || popover.type !== 'predadd') break;
        closePopover({ runCancel: false });
        break;
      case 'pred-add-selected':
        acceptSelectedPredecessors({ closeAfter: true });
        break;
      case 'pred-remove': {
        if (!popover || (popover.type !== 'predecessor' && popover.type !== 'predadd')) break;
        if (removePredecessor(popover, el.dataset.predKey)) {
          markDirty();
          rerenderPopoverPreservingScroll();
          queueGanttChartRender();
        }
        break;
      }
      case 'pred-history-toggle': {
        if (!popover || popover.type !== 'predecessor') break;
        popover.historyOpen = !popover.historyOpen;
        rerenderPopoverPreservingScroll();
        break;
      }
      case 'gantt-locate': {
        const wasPinned = tipState.pinned && tipState.target === el;
        locateWorkInEditor(el.dataset.projectId, el.dataset.rowId, el.dataset.colId);
        if (isMobileUi() && !wasPinned) showTooltipFor(el, true);
        break;
      }
      case 'gantt-mode':
        setGanttMode(el.dataset.mode);
        break;
      case 'bottom-view':
        setBottomView(el.dataset.view);
        break;
      case 'gantt-chip-remove':
        removeGanttSelection(el.dataset.projectId);
        break;
      case 'gantt-add-open':
        toggleGanttAddPopover(el);
        break;
      case 'gantt-multi-add':
        addGanttSelection(el.dataset.projectId);
        break;
      case 'editor-zoom-in':
        zoomEditorByStep(1);
        break;
      case 'editor-zoom-out':
        zoomEditorByStep(-1);
        break;
      case 'editor-zoom-100':
        resetEditorZoom();
        break;
      case 'editor-full-length':
        fitEditorHeight();
        break;
      case 'editor-full-width':
        fitEditorWidth();
        break;
      case 'gantt-zoom-in':
        zoomGanttByStep(1);
        break;
      case 'gantt-zoom-out':
        zoomGanttByStep(-1);
        break;
      case 'gantt-zoom-100':
        resetGanttZoom();
        break;
      case 'gantt-full-width':
        fitGanttWidth();
        break;
      case 'gantt-full-length':
        fitGanttHeight();
        break;
      case 'map-zoom-in':
        zoomMapByStep(1);
        break;
      case 'map-zoom-out':
        zoomMapByStep(-1);
        break;
      case 'map-zoom-100':
        resetMapZoom();
        break;
      case 'map-full-width':
        fitMapWidth();
        break;
      case 'map-full-length':
        fitMapHeight();
        break;
      case 'toggle-tab-menu':
        toggleTabMenu();
        break;
      case 'toggle-editor-sheet':
        toggleMobileSheet('editor');
        break;
      case 'toggle-gantt-sheet':
        toggleMobileSheet('gantt');
        break;
      case 'close-mobile-sheet':
        closeMobileSheets();
        break;
      case 'retry-save':
        if (state.saveStatus === 'dirty' || state.saveStatus === 'error') flushSave();
        break;
      default:
        break;
    }
  }

  async function confirmDeleteBook(button) {
    const id = button.dataset.bookId;
    if (!id) return;
    button.disabled = true;
    const oldText = button.textContent;
    button.textContent = 'DELETING…';
    try {
      if (isCloud()) await cloud().deleteBook(id);
      else await api(`/api/books/${encodeURIComponent(id)}`, { method: 'DELETE' });
      closeModal();
      await loadBooksList();
      renderBooks();
      showToast('Book deleted.');
    } catch (err) {
      button.disabled = false;
      button.textContent = oldText;
      if (err.status === 401) handleSessionLost();
      else showToast(err.message || 'Could not delete book.');
    }
  }

  async function handleNewBookSubmit(form) {
    const input = $('#new-book-name');
    const errorEl = $('#new-book-error');
    const btn = $('#new-book-submit');
    const name = input.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      errorEl.hidden = false;
      errorEl.textContent = 'Give the book a name first.';
      input.focus();
      return;
    }
    if (name.length > 60) {
      errorEl.hidden = false;
      errorEl.textContent = 'Book name must be 60 characters or fewer.';
      input.focus();
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = 'CREATING…';
    errorEl.hidden = true;
    try {
      const data = isCloud()
        ? await cloud().createBook(name, state.user)
        : await api('/api/books', { method: 'POST', body: { name } });
      closeModal();
      await loadBooksList();
      renderBooks();
      await openBook(data.book.id);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'CREATE BOOK →';
      errorEl.hidden = false;
      errorEl.textContent = err.message || 'Could not create book.';
      if (err.status === 401) handleSessionLost();
    }
  }

  /* ======================================================================
     EVENT LISTENERS
     ====================================================================== */

  function setupEvents() {
    // ---- Click delegation ----
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;

      if (rangeDragSuppressClick) {
        rangeDragSuppressClick = false;
        if (rangeDragSuppressTimer) {
          clearTimeout(rangeDragSuppressTimer);
          rangeDragSuppressTimer = null;
        }
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (t.closest('[data-tab-resize]')) return;

      if (t.matches('[data-backdrop]')) {
        closeModal();
        return;
      }

      if (t.matches('#share-link-input, #book-link-modal-input')) {
        t.select();
        return;
      }

      const authTab = t.closest('[data-auth-tab]');
      if (authTab) {
        switchAuthTab(authTab.dataset.authTab);
        return;
      }

      // Add-predecessor panel: clicking an editor cell body picks an event instead of
      // selecting/editing that cell, and never closes the add-predecessor panel by itself.
      // Cell tools (3-dot menu, conflict badge) keep their normal behavior.
      if (popover && popover.type === 'predadd' && !isReadOnly()) {
        const pickCell = t.closest('#editor-scroll .e-cell[data-row-id]');
        if (pickCell && !t.closest('.cell-tools')) {
          handlePredecessorCellPick(pickCell);
          return;
        }
      }

      const zoomEditBtn = t.closest('[data-zoom-edit]');
      if (zoomEditBtn) {
        startZoomEdit(zoomEditBtn);
        return;
      }

      const conflictBtn = t.closest('[data-conflict-btn]');
      if (conflictBtn) {
        if (tipState.pinned && tipState.target === conflictBtn) hideTooltip();
        else showTooltipFor(conflictBtn, true);
        return;
      }

      const actionEl = t.closest('[data-action]');
      if (actionEl) {
        if (actionEl.dataset.action === 'toggle-tab-menu') {
          toggleTabMenu();
          return;
        }
        if (t.closest('#tab-menu')) closeTabMenu();
        handleAction(actionEl.dataset.action, actionEl);
        return;
      }

      // Editor grid: clicking any cell selects it. Editing starts with Enter or double-click.
      const editorCell = t.closest('#editor-scroll .e-cell');
      if (editorCell && state.screen === 'app' && state.activeBook) {
        handleEditorCellPointer(editorCell);
        return;
      }

      if (!t.closest('#tab-menu-wrap')) closeTabMenu();

      const tab = t.closest('.tab');
      if (tab) {
        if (isMobileUi() && tab.classList.contains('is-active') && tab.dataset.tip) {
          toggleInfoTooltip(tab);
          return;
        }
        setActiveProject(tab.dataset.projectId);
        return;
      }

      const card = t.closest('.book-card');
      if (card) {
        openBook(card.dataset.bookId);
        return;
      }

      // Mobile: tap-to-show replaces hover tooltips on non-action info elements.
      if (isMobileUi()) {
        const infoEl = t.closest('[data-tip]');
        if (infoEl && !t.closest('input, textarea, select')) {
          if (infoEl.closest('[data-action]')) return;
          toggleInfoTooltip(infoEl);
          return;
        }
        if (!infoEl && tipState.pinned) hideTooltip();
      }

      // Clicking empty space clears the selected editor cell, same as pressing Escape.
      if (
        state.ui.selectedCell &&
        state.screen === 'app' &&
        !t.closest('#modal-root, #popover-root, #tab-menu, #tab-menu-wrap, #tooltip')
      ) {
        clearCellSelection();
      }
    });

    // ---- Double-click delegation: rename tabs, open date pickers and start cell editing ----
    document.addEventListener('dblclick', (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      const bookName = t.closest('.tab-menu-book');
      if (bookName) {
        beginBookRename(bookName);
        return;
      }
      const tabName = t.closest('.tab-name');
      if (tabName) {
        beginTabRename(tabName.dataset.projectId);
        return;
      }
      const cellEl = t.closest('#editor-scroll .e-cell');
      if (!cellEl || state.screen !== 'app' || !state.activeBook) return;
      if (t.closest('button[data-action]')) return; // menus, conflict badge, row delete, add-column rail
      if (cellEl.classList.contains('work-cell')) {
        if (t.closest('.cell-tools') || cellEl.classList.contains('is-editing')) return;
        enterWorkCellEdit(cellEl);
        return;
      }
      if (cellEl.classList.contains('date-cell') || cellEl.classList.contains('ends-cell')) {
        const kind = cellEl.classList.contains('date-cell') ? 'date' : 'ends';
        const colId = kind === 'ends' ? cellEl.dataset.colId || '' : '';
        const prev = state.ui.selectedCell;
        const wasSelected = !!prev && prev.kind === kind && prev.rowId === cellEl.dataset.rowId && (prev.colId || '') === colId;
        if (!wasSelected) selectCell(kind, cellEl.dataset.rowId, colId);
        const alreadyOpen = !!popover && popover.type === 'datepicker' && popover.rowId === cellEl.dataset.rowId && (popover.endColId || '') === colId;
        if (!alreadyOpen) editSelectedCell();
      }
    });

    // Leaving a work input ends edit mode (the change event commits the typed value).
    document.addEventListener('focusout', (e) => {
      const t = e.target;
      if (t instanceof Element && t.matches('[data-work-input]')) exitWorkCellEdit(t);
    });

    // ---- Input / change ----
    document.addEventListener('focusin', (e) => {
      const t = e.target;
      if (t instanceof Element && t.matches('[data-work-input]')) {
        t.dataset.origValue = t.value;
        const cellEl = t.closest('.work-cell');
        if (cellEl) highlightWorkFromEditor(cellEl.dataset.rowId, cellEl.dataset.colId);
      }
    });

    document.addEventListener('input', (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.matches('#search-input')) {
        updateSearchQuery(t.value);
        return;
      }
      if (t.matches('.pred-search-input')) {
        applyPredecessorSearchFilter(t.value);
        return;
      }
      if (t.matches('[data-work-input]')) {
        handleWorkInput(e);
        return;
      }
      if (t.matches('[data-zoom-slider="editor"]')) {
        setEditorZoom(Number(t.value) / 100, { preserveCenter: true });
        return;
      }
      if (t.matches('[data-zoom-slider="gantt"]')) {
        setGanttManualScale(Number(t.value) / 100, { centerZoom: true });
        return;
      }
      if (t.matches('[data-zoom-slider="map"]')) {
        setMapManualScale(Number(t.value) / 100, { centerZoom: true });
        return;
      }
      if (t.matches('.pred-check')) {
        const panel = popoverRoot().firstElementChild;
        if (!panel) return;
        const count = $$('.pred-check:checked', panel).length;
        const btn = panel.querySelector('[data-pred-add]');
        if (btn) {
          btn.disabled = count === 0;
          btn.textContent = count > 0 ? `ADD SELECTED (${count})` : 'ADD SELECTED';
        }
      }
    });

    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.matches('[data-work-input]')) {
        commitWorkInputEdit(t);
        return;
      }
      if (t.matches('[data-done-check]')) {
        setCellDone(t.dataset.rowId, t.dataset.colId, t.checked);
        return;
      }
      if (t.matches('select[data-share-role]')) {
        handleShareRoleChange(t);
        return;
      }
      if (t.matches('.pred-check')) {
        const panel = popoverRoot().firstElementChild;
        if (!panel) return;
        const count = $$('.pred-check:checked', panel).length;
        const btn = panel.querySelector('[data-pred-add]');
        if (btn) {
          btn.disabled = count === 0;
          btn.textContent = count > 0 ? `ADD SELECTED (${count})` : 'ADD SELECTED';
        }
      }
    });

    // ---- Keyboard ----
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;

      // ---- Global search shortcut: Ctrl+K (Cmd+K on macOS) ----
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        if ((state.user || state.guestDemo) && (state.screen === 'books' || state.screen === 'app')) {
          e.preventDefault();
          const modalRoot = $('#modal-root');
          if (modalKind === 'search' && modalRoot && !modalRoot.hidden) {
            const inp = $('#search-input');
            if (inp) {
              inp.focus();
              inp.select();
            }
          } else if (!modalRoot || modalRoot.hidden) {
            openSearchMenu();
          }
          return;
        }
      }

      // ---- Excel-style copy / cut / paste / undo of the selected cell range ----
      const modKey = e.ctrlKey || e.metaKey;
      const shortcutKey = e.code === 'KeyC' ? 'c' : e.code === 'KeyV' ? 'v' : e.code === 'KeyX' ? 'x' : e.code === 'KeyZ' ? 'z' : (e.key || '').toLowerCase();
      if (modKey && !e.altKey && !e.shiftKey && (shortcutKey === 'c' || shortcutKey === 'v' || shortcutKey === 'x' || shortcutKey === 'z')) {
        if (state.screen === 'app' && state.activeBook && $('#modal-root') && $('#modal-root').hidden && !isTextEntryTarget(t)) {
          if (shortcutKey === 'z') {
            e.preventDefault();
            undoLastAction();
            return;
          }
          if (shortcutKey === 'c') {
            if (copySelectionToClipboard()) {
              e.preventDefault();
              return;
            }
          } else if (shortcutKey === 'x') {
            if (cutSelectionToClipboard()) {
              e.preventDefault();
              return;
            }
          } else if (cellClipboard) {
            e.preventDefault();
            pasteCellClipboard();
            return;
          }
        }
      }

      // ---- Backspace / Delete removes the contents of the selected cell(s) ----
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey &&
        state.screen === 'app' && state.activeBook &&
        $('#modal-root') && $('#modal-root').hidden &&
        !state.ui.openMobileSheet &&
        !$('#tab-menu-wrap')?.classList.contains('is-open') &&
        !isTextEntryTarget(t) &&
        (state.ui.selectedCell || state.ui.rangeSelection)
      ) {
        e.preventDefault();
        deleteSelectedContents();
        return;
      }

      // ---- Search menu keyboard navigation ----
      if (modalKind === 'search' && $('#modal-root') && !$('#modal-root').hidden) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          moveSearchActive(e.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if (e.key === 'Enter' && t.matches('#search-input')) {
          e.preventDefault();
          if (searchState) pickSearchResult(searchState.active || 0);
          return;
        }
      }

      // ---- Share dialog: Space or Enter accepts the typed email/ID, ready for the next one ----
      if (t.matches('#share-add-id') && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        handleShareAddSubmit();
        return;
      }

      if (e.key === 'Escape') {
        if (t.matches('[data-work-input]') && t.closest('.work-cell.is-editing')) {
          t.blur();
          e.preventDefault();
          return;
        }
        if (popover) {
          closePopover();
          e.preventDefault();
          return;
        }
        if (!$('#modal-root').hidden) {
          closeModal();
          e.preventDefault();
          return;
        }
        const tabMenuWrap = $('#tab-menu-wrap');
        if (tabMenuWrap && tabMenuWrap.classList.contains('is-open')) {
          closeTabMenu();
          e.preventDefault();
          return;
        }
        if (state.ui.openMobileSheet) {
          closeMobileSheets();
          e.preventDefault();
          return;
        }
        const passiveWorkInput = t.matches('[data-work-input]') && !t.closest('.work-cell.is-editing');
        if (state.ui.selectedCell && state.screen === 'app' && (!t.matches('input, textarea, select') || passiveWorkInput)) {
          clearCellSelection();
          e.preventDefault();
          return;
        }
        if (state.ui.locatedWork) {
          clearLocatedWork();
          e.preventDefault();
          return;
        }
        if (tipState.target) {
          hideTooltip();
          e.preventDefault();
          return;
        }
      }

      // ---- Enter exits the cell menu (Alt+M) and Ancestor Manager (Alt+A);
      // in the manager any ticked candidates are accepted first when possible.
      if (
        e.key === 'Enter' &&
        !e.isComposing &&
        popover &&
        (popover.type === 'predecessor' || popover.type === 'predadd') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        if (popover.type === 'predadd') {
          const picks = selectedPredecessorPicks();
          if (picks.length) acceptSelectedPredecessors({ closeAfter: true });
        }
        if (popover) closePopover({ runCancel: false });
        return;
      }

      // ---- Editor keyboard shortcuts: Alt+N (row), Alt+M (cell menu), Alt+A (ancestor manager), Shift+C (column) ----
      {
        const el = t;
        const inputType = el.matches('input') ? String(el.getAttribute('type') || 'text').toLowerCase() : '';
        // Locating a Gantt/Map bar focuses the selected cell's read-only work input;
        // that is a passive selection, not edit mode, so shortcuts must still work.
        const passiveWorkInput = el.matches('[data-work-input]') && !el.closest('.work-cell.is-editing');
        const typing = !passiveWorkInput && (
          el.matches('textarea, select, [contenteditable="true"]') ||
          (el.matches('input') && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color'].includes(inputType))
        );
        const letter = e.code && /^Key[A-Z]$/.test(e.code)
          ? e.code.slice(3).toLowerCase()
          : (e.keyCode >= 65 && e.keyCode <= 90 ? String.fromCharCode(e.keyCode).toLowerCase() : (e.key && e.key.length === 1 ? e.key.toLowerCase() : ''));
        const shortcutsAllowed =
          !typing &&
          state.screen === 'app' &&
          state.activeBook &&
          $('#modal-root') &&
          $('#modal-root').hidden &&
          !e.ctrlKey &&
          !e.metaKey;
        if (shortcutsAllowed && e.shiftKey && !e.altKey) {
          if (letter === 'c') {
            e.preventDefault();
            addColumn();
            return;
          }
        }
        if (shortcutsAllowed && e.altKey && !e.shiftKey) {
          if (letter === 'n') {
            e.preventDefault();
            addRow(false);
            return;
          }
          if (letter === 'a') {
            if (openPredecessorForSelected({ adding: true })) {
              e.preventDefault();
              return;
            }
          }
          if (letter === 'm') {
            if (openPredecessorForSelected({ adding: false })) {
              e.preventDefault();
              return;
            }
          }
        }
      }

      // Enter while editing a task input commits the value and moves selection to the cell below.
      // (A read-only work input can be focused by locating a Gantt bar; that is not edit mode.)
      if (e.key === 'Enter' && t.matches('[data-work-input]') && t.closest('.work-cell.is-editing')) {
        e.preventDefault();
        const rowId = t.dataset.rowId;
        const colId = t.dataset.colId;
        t.blur();
        selectCellBelow(rowId, colId);
        return;
      }

      // ---- Editor keyboard navigation + Enter to edit when a cell is selected ----
      if (
        state.screen === 'app' &&
        state.activeBook &&
        $('#modal-root') &&
        $('#modal-root').hidden &&
        !popover &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const workInput = t.matches('[data-work-input]');
        const typing = workInput
          ? !!t.closest('.work-cell.is-editing')
          : t.matches('input, textarea, select, [contenteditable="true"]');
        const ae = document.activeElement;
        const inEditor = !ae || ae === document.body || (ae instanceof Element && !!ae.closest('#editor-scroll'));
        if (!typing && inEditor) {
          // Excel-style type-to-edit: typing any character on a selected task cell starts
          // editing and replaces the old value with the typed character.
          if (e.key.length === 1 && !e.isComposing) {
            const ref = normalizedCellSelection(activeProject());
            if (ref && ref.kind === 'work') {
              const cellEl = cellElForRef(ref);
              if (cellEl && enterWorkCellEdit(cellEl)) {
                e.preventDefault();
                const input = cellEl.querySelector('[data-work-input]');
                if (input) {
                  input.value = e.key;
                  input.dispatchEvent(new Event('input', { bubbles: true }));
                  try {
                    input.setSelectionRange(1, 1);
                  } catch {
                    /* ignore */
                  }
                }
                return;
              }
            }
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            if (state.ui.selectedCell && navigateCellSelection(e.key.slice(5).toLowerCase())) {
              e.preventDefault();
              return;
            }
          }
          if (e.key === 'Enter') {
            // A read-only work input focused by locating a Gantt bar is passive, not a form control
            // that should swallow Enter — Enter still starts editing the selected cell.
            const interactive = workInput ? null : t.closest('button, a, input, select, textarea, [contenteditable="true"]');
            const allowedTrigger = !!interactive && interactive.matches('.date-trigger, .ends-trigger');
            if (state.ui.selectedCell && (!interactive || allowedTrigger)) {
              e.preventDefault();
              editSelectedCell();
              return;
            }
          }
        }
      }

      if ((e.key === 'Enter' || e.key === ' ') && t.matches('.book-card')) {
        e.preventDefault();
        openBook(t.dataset.bookId);
        return;
      }

      // Focus trap inside modals / drawer.
      if (e.key === 'Tab' && !$('#modal-root').hidden) {
        const root = $('#modal-root');
        const focusable = $$('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])', root).filter((node) => node.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    // ---- Submit ----
    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (form.id === 'auth-form') {
        e.preventDefault();
        handleAuthSubmit();
      } else if (form.id === 'new-book-form') {
        e.preventDefault();
        handleNewBookSubmit(form);
      } else if (form.id === 'share-add-form') {
        e.preventDefault();
        handleShareAddSubmit();
      } else if (form.id === 'admin-create-form') {
        e.preventDefault();
        handleAdminCreateSubmit();
      }
    });

    // ---- Outside pointerdown: close popovers, sheets, pinned tooltips ----
    document.addEventListener('pointerdown', (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      rangeDragSuppressClick = false;

      // Drag the Ancestor Manager panel by its header or target context bar.
      if (popover && popover.type === 'predadd' && !isMobileUi()) {
        const dragHandle =
          t.closest('#popover-root .popover-predadd .popover-head') ||
          t.closest('#popover-root .popover-predadd .pred-context');
        if (dragHandle && !t.closest('.pop-close')) {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const panel = popoverRoot().firstElementChild;
          if (panel) {
            e.preventDefault();
            startPopoverDrag(e, panel, popover);
            return;
          }
        }
      }

      if (tipState.target) {
        if (tipState.pinned) {
          if (!tipState.target.contains(t)) hideTooltip();
        } else {
          hideTooltip();
        }
      }

      if (popover && !popoverRoot().contains(t) && !t.closest('[data-pop-trigger]')) {
        const addingPred = popover.type === 'predadd' && !isReadOnly();
        const pickCell = addingPred && t.closest('#editor-scroll .e-cell[data-row-id]');
        if (!pickCell) closePopover();
      }

      const tabMenuWrap = $('#tab-menu-wrap');
      if (tabMenuWrap && tabMenuWrap.classList.contains('is-open') && !tabMenuWrap.contains(t)) {
        closeTabMenu();
      }

      if (state.ui.openMobileSheet) {
        const insideSheet = t.closest('.mobile-sheet');
        const insideFab = t.closest('.fab');
        const insidePopover = popoverRoot().contains(t);
        if (!insideSheet && !insideFab && !insidePopover) closeMobileSheets();
      }
    });

    // ---- Hover tooltips (desktop pointer only; mobile uses tap-to-show) ----
    document.addEventListener('mouseover', (e) => {
      if (isMobileUi()) {
        if (tipState.target && !tipState.pinned) hideTooltip();
        return;
      }
      if (tipState.pinned) return;
      if (
        document.body.classList.contains('is-resizing-col') ||
        document.body.classList.contains('is-resizing-row') ||
        document.body.classList.contains('is-resizing-tab') ||
        document.body.classList.contains('is-selecting-range')
      ) {
        hideTooltip();
        return;
      }
      if (popover || !$('#modal-root').hidden) {
        if (tipState.target) hideTooltip();
        return;
      }
      const t = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
      if (!t) {
        if (tipState.target) hideTooltip();
        return;
      }
      if (tipState.target === t) return;
      showTooltipFor(t, false);
    });

    document.addEventListener('mouseout', (e) => {
      if (isMobileUi() || tipState.pinned) return;
      const t = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
      if (!t || tipState.target !== t) return;
      const related = e.relatedTarget;
      if (related instanceof Node && t.contains(related)) return;
      hideTooltip();
    });

    // ---- Scroll: dismiss transient layers (pinned tooltips follow their anchor) ----
    document.addEventListener('scroll', (e) => {
      const t = e.target;
      if (tipState.pinned && tipState.target) {
        const target = tipState.target;
        if (!target.isConnected) {
          hideTooltip();
        } else {
          const r = target.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) hideTooltip();
          else positionTooltip(target);
        }
      } else {
        hideTooltip();
      }
      if (popover) {
        const insidePopover = t instanceof Element && popoverRoot().contains(t);
        if (!insidePopover) {
          // Selecting a cell can programmatically scroll the editor/Gantt just before its
          // three-dot menu opens; that queued scroll event must not instantly close the menu.
          const fromPanel = t instanceof Element && !!t.closest('#editor-scroll, #gantt-scroll');
          const justOpened = performance.now() - (popover.openedAt || 0) < 400;
          if (!(fromPanel && justOpened)) {
            // Wheel/trackpad scrolling on a popover that sits above the Gantt chart must not
            // dismiss it if scroll chaining reaches the chart underneath while the pointer is
            // still over the popover.
            const popEl = popoverRoot().firstElementChild;
            const pointerOnPopover = !!(popEl && popEl.matches(':hover'));
            if (!pointerOnPopover) closePopover();
          }
        }
      }
    }, true);

    // ---- Window resize ----
    window.addEventListener('resize', () => {
      hideTooltip();
      if (popover) closePopover();
      if (window.innerWidth > 760 && state.ui.openMobileSheet) closeMobileSheets();
      else if (state.ui.openMobileSheet) syncMobileSheetDom();
      if (state.screen === 'app') applySplit(state.ui.splitFrac);
    });

    // ---- Page lifecycle: keepalive save ----
    window.addEventListener('pagehide', () => {
      if (state.activeBook && dataVersion > savedVersion) saveKeepalive();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && state.activeBook && dataVersion > savedVersion) saveKeepalive();
    });
  }

  function setupObservers() {
    const ganttScroll = $('#gantt-scroll');
    if ('ResizeObserver' in window && ganttScroll) {
      // Only a width change matters (e.g. rotation / window resize). Height can
      // flicker when a horizontal scrollbar appears; re-rendering on that would loop.
      let lastWidth = ganttScroll.clientWidth;
      const ro = new ResizeObserver(() => {
        if (state.screen !== 'app' || !state.activeBook || state.ui.dragging) return;
        const nextWidth = ganttScroll.clientWidth;
        if (nextWidth === lastWidth) return;
        lastWidth = nextWidth;
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = null;
          if (state.screen !== 'app' || !state.activeBook || state.ui.dragging) return;
          renderGanttChart({ preserveScroll: true });
          syncGanttUI();
        });
      });
      ro.observe(ganttScroll);
    }
  }

  async function detectBackend() {
    const cfg = window.SPT_CONFIG || {};
    const cloudReady = !!(window.SPTCloud && window.SPTCloud.configured());
    let params = new URLSearchParams(location.search);
    try {
      if (params.has('cloud')) sessionStorage.setItem('spt.forceCloud', '1');
      if (params.has('local')) sessionStorage.removeItem('spt.forceCloud');
    } catch {
      /* sessionStorage may be blocked; URL flags then apply to this load only */
    }
    let forcedCloud = false;
    try {
      forcedCloud = params.has('cloud') || sessionStorage.getItem('spt.forceCloud') === '1';
    } catch {
      forcedCloud = params.has('cloud');
    }
    const oauthReturn = params.has('code') || params.has('error') || params.has('error_description') || /(?:^#|&)(?:access_token|error|error_description|error_code)=/.test(location.hash);
    const host = location.hostname;
    const localHost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    if (forcedCloud && cloudReady) return 'supabase';
    if (oauthReturn && cloudReady) return 'supabase';
    if (cfg.backend === 'supabase' && cloudReady) return 'supabase';
    if (!localHost) return 'supabase';
    if (cfg.backend === 'local') return 'local';
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) return 'local';
    } catch {
      /* no local server: fall through to cloud if it is configured */
    }
    return cloudReady ? 'supabase' : 'local';
  }

  async function boot() {
    setupEvents();
    setupObservers();
    setupSplitter();
    setupEditorColumnResize();
    setupEditorRangeSelection();
    setupTabResize();
    setupGanttResize();
    refreshThemeUi();
    window.addEventListener('spt-theme-change', refreshThemeUi);
    BACKEND = await detectBackend();
    applyBackendUi();
    switchAuthTab('login');
    showScreen('auth');

    if (isCloud()) {
      if (!cloud()?.configured()) {
        setAuthError('Cloud sign-in is not configured yet. Add your Supabase project URL and anon/publishable key to public/config.js.');
        return;
      }
      try {
        const init = await cloud().init();
        if (init.error) setAuthError(init.error);
        if (!init.user) {
          // A book URL opened while signed out: the public demo opens directly without
          // an account; any other book asks the visitor to sign in (after which the
          // pending ?book=<id> route is opened and checked for access).
          const wanted = requestedBookId();
          if (!init.error && wanted) {
            try {
              const demo = await cloud().getPublicDemo();
              if (demo && demo.id === wanted && applyGuestDemo(demo)) return;
            } catch {
              /* not the public demo, or offline */
            }
            setAuthError('Sign in with the email that was given access to open this book.', true);
          }
          return; // Signed out (or waiting for the user to read the error).
        }
        await finishSignIn(init.user);
      } catch (err) {
        if (err.status !== 401) setAuthError(err.message || 'Could not reach the cloud service.');
      }
      return;
    }

    try {
      const data = await api('/api/me');
      if (!data.user) {
        if (requestedBookId()) setAuthError('Sign in to open this book link.', true);
        return; // Signed out: stay on the access screen.
      }
      await finishSignIn(data.user);
    } catch (err) {
      if (err.status !== 401) {
        setAuthError(err.message || 'Could not reach the local server.');
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
