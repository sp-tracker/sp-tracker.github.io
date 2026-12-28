// Recreates the demo book "UHPC Casting — Demo" with two populated projects.
// Run from the project folder:  node scripts/create-demo-book.mjs
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(path.join(ROOT, 'data', 'tracker.db'));
db.exec('PRAGMA busy_timeout = 4000; PRAGMA foreign_keys = ON;');

const BOOK_NAME = 'UHPC Casting — Demo';
const user =
  db.prepare("SELECT id, username FROM users WHERE username = 'sajid' COLLATE NOCASE").get() ||
  db.prepare('SELECT id, username FROM users ORDER BY created_at ASC LIMIT 1').get();

if (!user) {
  console.error('No account exists yet. Create an account in the tracker first, then run this script again.');
  process.exit(1);
}

const now = new Date().toISOString();
const newId = (prefix, bytes = 6) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(2, 4)}`;

const audit = () => ({
  createdAt: now,
  createdBy: user.id,
  createdByUsername: user.username,
  updatedAt: now,
  updatedBy: user.id,
  updatedByUsername: user.username,
});

function makeHistory(action, detail) {
  return { id: newId('h'), action, detail, at: now, by: user.id, byUsername: user.username };
}

function makeProject({ name, color, columns, rows, links }) {
  const cols = columns.map(([colName, hex]) => ({
    id: newId('c'),
    name: colName,
    color: hex,
    width: 200,
    ...audit(),
    history: [makeHistory('created', `Task column “${colName}” created.`)],
  }));
  const rowObjs = rows.map(([date]) => ({
    id: newId('r'),
    date,
    cells: {},
    ...audit(),
  }));

  const cellMap = new Map();
  rows.forEach(([, values], ri) => {
    values.forEach((value, ci) => {
      if (!value) return;
      const row = rowObjs[ri];
      const col = cols[ci];
      const cell = {
        value,
        endDate: '',
        ...audit(),
        predecessors: [],
        history: [
          {
            id: newId('h'),
            action: 'created',
            detail: `Event “${value.length > 48 ? `${value.slice(0, 47)}…` : value}” created.`,
            at: now,
            by: user.id,
            byUsername: user.username,
          },
        ],
      };
      row.cells[col.id] = cell;
      cellMap.set(`${ri}:${ci}`, { cell, row, col, ri, ci, value });
    });
  });

  for (const [targetRi, targetCi, sourceRi, sourceCi] of links) {
    const target = cellMap.get(`${targetRi}:${targetCi}`);
    const source = cellMap.get(`${sourceRi}:${sourceCi}`);
    if (!target || !source) {
      throw new Error(`Invalid demo link ${targetRi}:${targetCi} <- ${sourceRi}:${sourceCi} in ${name}`);
    }
    const sourceKey = `${rowObjs[sourceRi].id}:${cols[sourceCi].id}`;
    const sourceLabel = `${source.col.name} · Row ${sourceRi + 1} · ${fmtDate(rows[sourceRi][0])} · “${source.value}”`;
    target.cell.predecessors.push({
      key: sourceKey,
      anchor: 'start',
      addedAt: now,
      addedBy: user.id,
      addedByUsername: user.username,
    });
    target.cell.history.push({
      id: newId('h'),
      action: 'predecessor-added',
      detail: `Ancestor added · ${sourceLabel} (start date)`,
      at: now,
      by: user.id,
      byUsername: user.username,
    });
  }

  return {
    id: newId('p'),
    name,
    color,
    dateWidth: 124,
    endsWidth: 88,
    ...audit(),
    history: [
      makeHistory('created', `Project “${name}” created with ${cols.length} task columns and ${rowObjs.length} rows.`),
    ],
    columns: cols,
    rows: rowObjs,
  };
}

/* --------------------------------------------------------------------------
   Project 1 — 1st Casting (normal strength matrix + wire specimens + circuit)
   -------------------------------------------------------------------------- */
const projectOne = makeProject({
  name: '1st Casting — Matrix',
  color: '#CE962F',
  columns: [
    ['TASK 1', '#4C9A6B'],
    ['TASK 2', '#C25A3C'],
    ['TASK 3', '#4D7FBF'],
    ['TASK 4', '#CE962F'],
  ],
  rows: [
    ['2026-12-28', ['1st casting — normal strength matrix concrete', 'Attach wire — 6 specimens', '', '']],
    ['2026-12-30', ['', '6 specimens', 'Demold 6 specimens', '']],
    ['2026-12-31', ['', '6 specimens', 'Demold 6 specimens', '']],
    ['2027-01-03', ['', '6 specimens', 'Demold 6 specimens', '']],
    ['2027-02-01', ['', 'UHPC 28-day strength test — ends 1 Feb', '', 'Attach circuit — 3/3 weeks reading']],
    ['2027-02-22', ['', '', '', 'Three-week circuit reading complete']],
  ],
  links: [
    [0, 1, 0, 0],
    [1, 2, 1, 1],
    [2, 2, 2, 1],
    [3, 2, 3, 1],
    [4, 3, 0, 1],
    [4, 3, 1, 1],
    [4, 3, 2, 1],
    [4, 3, 3, 1],
    [5, 3, 4, 3],
  ],
});

/* --------------------------------------------------------------------------
   Project 2 — Round 2 (four UHPC batches, circuit tests, programme wrap-up)
   -------------------------------------------------------------------------- */
const projectTwo = makeProject({
  name: 'Round 2 — UHPC',
  color: '#2F9C99',
  columns: [
    ['TASK 1', '#C25A3C'],
    ['TASK 2', '#4D7FBF'],
    ['TASK 3', '#8FA33F'],
    ['TASK 4', '#C2547A'],
  ],
  rows: [
    ['2027-01-23', ['Round 2 casting — batch 1 (6 specimens)', '6 specimens — batch 1', '', '']],
    ['2027-01-25', ['Round 2 casting — batch 2 (6 specimens)', '6 specimens — batch 2', 'Batch 1 demolded', '']],
    ['2027-01-26', ['Round 2 casting — batch 3 (6 specimens)', '6 specimens — batch 3', '', '']],
    ['2027-01-28', ['Round 2 casting — batch 4 (6 specimens)', '6 specimens — batch 4', 'Batches 2–3 demolded', '']],
    ['2027-02-20', ['', '', '', 'Circuit test — batch 1 (6 specimens)']],
    ['2027-02-25', ['', '', '', 'Circuit test — batches 2–4 (18 specimens)']],
    ['2027-06-01', ['', '', '', 'Round 2 ends — 2-round programme complete']],
  ],
  links: [
    [0, 1, 0, 0],
    [1, 1, 1, 0],
    [2, 1, 2, 0],
    [3, 1, 3, 0],
    [1, 2, 0, 1],
    [3, 2, 1, 1],
    [3, 2, 2, 1],
    [4, 3, 0, 1],
    [5, 3, 1, 1],
    [5, 3, 2, 1],
    [5, 3, 3, 1],
    [6, 3, 4, 3],
    [6, 3, 5, 3],
  ],
});

const state = {
  version: 1,
  projects: [projectOne, projectTwo],
  removalLog: [],
};

try {
  db.prepare('DELETE FROM books WHERE name = ?').run(BOOK_NAME);
  const bookId = newId('bk');
  db.prepare(
    `INSERT INTO books (id, name, data, created_at, created_by, created_by_username, updated_at, updated_by, updated_by_username)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(bookId, BOOK_NAME, JSON.stringify(state), now, user.id, user.username, now, user.id, user.username);
  console.log(`Created demo book “${BOOK_NAME}” (${bookId}) for ${user.username} / ${user.id}`);
  console.log(`  • ${projectOne.name}: ${projectOne.rows.length} rows, ${projectOne.columns.length} columns`);
  console.log(`  • ${projectTwo.name}: ${projectTwo.rows.length} rows, ${projectTwo.columns.length} columns`);
} finally {
  db.close();
}
