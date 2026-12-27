// Creates (or replaces) the cloud-mode example book with three populated projects,
// owned by the given email. Needs the Supabase project URL and SERVICE ROLE key
// (never commit the key):
//
//   PowerShell:
//     $env:SUPABASE_URL="https://<ref>.supabase.co"
//     $env:SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"
//     $env:OWNER_EMAIL="sadmansajid@iut-dhaka.edu"      # optional, this is the default
//     node scripts/create-cloud-example-book.mjs
//
import crypto from 'node:crypto';

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const OWNER_EMAIL = String(process.env.OWNER_EMAIL || 'sadmansajid@iut-dhaka.edu').trim().toLowerCase();
const PUBLIC_DEMO = process.env.PUBLIC_DEMO === '1';
const BOOK_NAME = 'Solar Rooftop Programme — Example';

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.');
  process.exit(1);
}

const svcHeaders = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Retries transient connection timeouts without repeating non-idempotent calls blindly.
async function sbFetch(url, options, tries = 5) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      return await fetch(url, options);
    } catch (err) {
      lastErr = err;
      if (attempt < tries) await sleep(attempt * 1200);
    }
  }
  throw lastErr;
}
const newId = (prefix, bytes = 6) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
const BASE_TIME = '2026-11-24T09:00:00.000Z';
const LINK_TIME = '2026-11-24T09:20:00.000Z';
const BOOK_CREATED_AT = '2026-11-24T09:00:00.000Z';
const BOOK_UPDATED_AT = '2026-12-27T08:30:00.000Z';

/* -------------------------------------------------------------------------- */
/* Owner                                                                      */
/* -------------------------------------------------------------------------- */

async function getOrCreateOwner() {
  const find = async () => {
    const res = await sbFetch(
      `${SUPABASE_URL}/rest/v1/profiles?email=eq.${encodeURIComponent(OWNER_EMAIL)}&select=id,username,email`,
      { headers: svcHeaders }
    );
    if (!res.ok) throw new Error(`profiles lookup failed: ${res.status} ${await res.text()}`);
    return (await res.json())[0] || null;
  };
  let profile = await find();
  if (profile) return profile;

  const local = OWNER_EMAIL.split('@')[0].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24) || 'owner';
  const password = crypto.randomBytes(24).toString('base64url');
  if (!profile) {
    // Bail out before creating an auth user if the network is unreachable right now.
    await sbFetch(`${SUPABASE_URL}/rest/v1/app_settings?select=id&id=eq.true`, { headers: svcHeaders });
    const create = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: svcHeaders,
      body: JSON.stringify({
        email: OWNER_EMAIL,
        password,
        email_confirm: true,
        user_metadata: { username: local, display_name: local },
      }),
    });
    if (!create.ok) {
      const text = await create.text();
      if (!/already|exists|registered/i.test(text)) throw new Error(`could not create owner account: ${create.status} ${text}`);
    }
  }
  profile = await find();
  if (!profile) throw new Error(`Owner profile for ${OWNER_EMAIL} was not created. Is the database schema installed?`);
  return profile;
}

/* -------------------------------------------------------------------------- */
/* Book state builder                                                         */
/* -------------------------------------------------------------------------- */

function makeProject(owner, { name, color, columns, rows, ends = {}, done = {}, links = [] }) {
  const user = { id: owner.id, username: owner.username };
  const ownerAudit = () => ({
    createdAt: BASE_TIME,
    createdBy: user.id,
    createdByUsername: user.username,
    updatedAt: BASE_TIME,
    updatedBy: user.id,
    updatedByUsername: user.username,
  });
  const historyEntry = (action, detail, at = BASE_TIME) => ({
    id: newId('h'),
    action,
    detail,
    at,
    by: user.id,
    byUsername: user.username,
  });

  const cols = columns.map((hex, ci) => ({
    id: newId('c'),
    name: `TASK ${ci + 1}`,
    color: hex,
    width: 200,
    ...ownerAudit(),
    history: [historyEntry('created', `Task column “TASK ${ci + 1}” created.`)],
  }));

  const rowObjs = rows.map(([date]) => ({
    id: newId('r'),
    date,
    cells: {},
    ...ownerAudit(),
  }));

  const cellMap = new Map();

  rows.forEach(([, values], ri) => {
    if (!Array.isArray(values)) return;
    values.forEach((value, ci) => {
      if (!value) return;
      const row = rowObjs[ri];
      const col = cols[ci];
      if (!row || !col) return;
      const key = `${ri}:${ci}`;
      const doneAt = done[key] || '';
      const endDate = ends[key] || '';
      const cell = {
        value,
        endDate,
        done: !!doneAt,
        doneAt: doneAt || '',
        doneBy: doneAt ? user.id : '',
        doneByUsername: doneAt ? user.username : '',
        createdAt: BASE_TIME,
        createdBy: user.id,
        createdByUsername: user.username,
        updatedAt: doneAt || BASE_TIME,
        updatedBy: user.id,
        updatedByUsername: user.username,
        predecessors: [],
        history: [historyEntry('created', `Event “${value}” created.`)],
      };
      if (doneAt) {
        cell.history.push(historyEntry('done', `Event “${value}” marked as done.`, doneAt));
      }
      row.cells[col.id] = cell;
      cellMap.set(key, { cell, row, col, ri, ci, value });
    });
  });

  for (const [tRi, tCi, sRi, sCi, anchor = 'start'] of links) {
    const target = cellMap.get(`${tRi}:${tCi}`);
    const source = cellMap.get(`${sRi}:${sCi}`);
    if (!target || !source) throw new Error(`Invalid link ${tRi}:${tCi} <- ${sRi}:${sCi} in ${name}`);
    const anchorLabel = anchor === 'end' ? 'end date' : 'start date';
    target.cell.predecessors.push({
      key: `${source.row.id}:${source.col.id}`,
      anchor: anchor === 'end' ? 'end' : 'start',
      addedAt: LINK_TIME,
      addedBy: user.id,
      addedByUsername: user.username,
    });
    target.cell.history.push(
      historyEntry(
        'predecessor-added',
        `Predecessor added · ${source.col.name} · “${source.value}” (${anchorLabel})`,
        LINK_TIME
      )
    );
  }

  return {
    id: newId('p'),
    name,
    color,
    dateWidth: 128,
    endsWidth: 88,
    ...ownerAudit(),
    history: [
      historyEntry('created', `Project “${name}” created with ${cols.length} task columns and ${rowObjs.length} rows.`),
    ],
    columns: cols,
    rows: rowObjs,
  };
}

/* -------------------------------------------------------------------------- */
/* Project 1 — Site Surveys & Design                                          */
/* -------------------------------------------------------------------------- */

const projectOne = makeProject(
  { id: '', username: '' },
  {
    name: 'Site Surveys & Design',
    color: '#CE962F',
    columns: ['#4C9A6B', '#C25A3C', '#4D7FBF', '#CE962F'],
    rows: [
      ['2026-12-01', ['Kick-off & site walk — Main Academic Block', 'Collect as-built drawings — Block A', '', '']],
      ['2026-12-03', ['Roof survey — Library & Auditorium', 'Structural load check — Block A', '', '']],
      ['2026-12-07', ['Roof survey — Workshop & Cafeteria', '', 'Shadow analysis — Block A & Library', '']],
      ['2026-12-10', ['', 'Load check — Library roof', '', 'BOQ draft — Phase 1']],
      ['2026-12-14', ['Geotechnical check — Workshop roof', '', 'String layout — Block A', '']],
      ['2026-12-21', ['', '', 'Layout drawing — Library', 'Wind load review']],
      ['2027-01-04', ['', '', '', 'Design review with estates office']],
      ['2027-01-11', ['', '', '', 'Final design package & sign-off']],
    ],
    ends: { '7:3': '2027-01-13' },
    done: {
      '0:0': '2026-12-01T14:20:00.000Z',
      '0:1': '2026-12-01T16:05:00.000Z',
      '1:0': '2026-12-03T13:10:00.000Z',
      '1:1': '2026-12-04T11:30:00.000Z',
      '2:0': '2026-12-07T15:40:00.000Z',
      '2:2': '2026-12-11T10:15:00.000Z',
    },
    links: [
      [1, 0, 0, 0, 'start'],
      [1, 1, 0, 1, 'end'],
      [2, 0, 1, 0, 'end'],
      [2, 2, 1, 0, 'start'],
      [3, 1, 1, 1, 'start'],
      [3, 3, 2, 2, 'end'],
      [4, 0, 2, 0, 'start'],
      [4, 2, 1, 1, 'end'],
      [5, 2, 3, 1, 'end'],
      [5, 3, 4, 2, 'start'],
      [6, 3, 5, 2, 'end'],
      [6, 3, 5, 3, 'end'],
      [7, 3, 6, 3, 'end'],
    ],
  }
);

/* -------------------------------------------------------------------------- */
/* Project 2 — Procurement & Installation                                    */
/* -------------------------------------------------------------------------- */

const projectTwo = makeProject(
  { id: '', username: '' },
  {
    name: 'Procurement & Installation',
    color: '#2F9C99',
    columns: ['#C25A3C', '#4D7FBF', '#8FA33F', '#C2547A'],
    rows: [
      ['2026-12-15', ['Prepare technical specification', 'Vendor shortlist & market scan', '', '']],
      ['2027-01-04', ['Issue tender — 240 kWp rooftop PV', 'Tender notice published', '', '']],
      ['2027-01-18', ['Bid evaluation & vendor selection', 'Procurement approval note', '', '']],
      ['2027-01-25', ['Purchase order issued', '', 'Module & inverter delivery — lot 1', '']],
      ['2027-02-01', ['Factory acceptance test — inverters', '', 'Delivery — lot 2 (mounting structure)', 'Site storage & security setup']],
      ['2027-02-08', ['Block A installation — 80 kWp', 'DC cabling & string combiner — Block A', 'Array frame torque check — Block A', 'Safety briefing & work permits']],
      ['2027-03-01', ['Library roof installation — 90 kWp', 'AC cabling & earthing — Library', '', '']],
      ['2027-03-22', ['Workshop roof installation — 70 kWp', '', 'Installation punch-list cleared', '']],
    ],
    ends: {
      '0:0': '2026-12-17',
      '1:0': '2027-01-06',
      '3:2': '2027-01-28',
      '5:0': '2027-02-19',
      '6:0': '2027-03-12',
      '7:0': '2027-03-31',
    },
    done: {
      '0:0': '2026-12-17T17:40:00.000Z',
      '0:1': '2026-12-18T12:10:00.000Z',
    },
    links: [
      [1, 0, 0, 0, 'end'],
      [1, 1, 0, 1, 'end'],
      [2, 0, 1, 0, 'end'],
      [2, 1, 1, 0, 'end'],
      [3, 0, 2, 0, 'end'],
      [3, 2, 3, 0, 'start'],
      [4, 2, 3, 2, 'end'],
      [4, 3, 3, 0, 'start'],
      [5, 0, 4, 0, 'end'],
      [5, 0, 4, 2, 'end'],
      [5, 0, 4, 3, 'end'],
      [5, 1, 3, 2, 'end'],
      [5, 2, 5, 0, 'end'],
      [5, 3, 4, 3, 'end'],
      [6, 0, 5, 0, 'end'],
      [6, 1, 5, 1, 'end'],
      [7, 0, 6, 0, 'end'],
      [7, 2, 7, 0, 'end'],
      [7, 2, 6, 0, 'end'],
    ],
  }
);

/* -------------------------------------------------------------------------- */
/* Project 3 — Commissioning & Handover                                       */
/* -------------------------------------------------------------------------- */

const projectThree = makeProject(
  { id: '', username: '' },
  {
    name: 'Commissioning & Handover',
    color: '#8059B3',
    columns: ['#4C9A6B', '#CE962F', '#8059B3', '#2F9C99'],
    rows: [
      ['2027-02-22', ['Grid interconnection application', 'Metering & protection study', '', '']],
      ['2027-03-08', ['Inverter commissioning — Block A', 'SCADA point list & network design', '', '']],
      ['2027-03-15', ['String testing & IV curve — Block A', '', 'Monitoring dashboard configuration', '']],
      ['2027-03-29', ['Inverter commissioning — Library', '', 'SCADA integration test', 'Operator training — estates staff']],
      ['2027-04-05', ['String testing & IV curve — Library', 'Performance ratio baseline test', '', '']],
      ['2027-04-12', ['Net-metering inspection & approval', '', 'O&M manual handover', 'Emergency response drill']],
      ['2027-04-26', ['Final acceptance test', 'As-built documentation package', '', '']],
      ['2027-04-28', ['Handover to campus estates', '', '', '']],
      ['2027-05-10', ['30-day performance review', 'Final programme report', '', '']],
    ],
    ends: { '3:3': '2027-03-30' },
    links: [
      [1, 0, 0, 0, 'start'],
      [1, 1, 0, 1, 'start'],
      [2, 0, 1, 0, 'end'],
      [2, 2, 1, 1, 'start'],
      [3, 0, 2, 0, 'end'],
      [3, 2, 2, 2, 'end'],
      [3, 3, 1, 1, 'end'],
      [4, 0, 3, 0, 'end'],
      [4, 1, 2, 0, 'end'],
      [5, 0, 4, 0, 'end'],
      [5, 2, 3, 2, 'end'],
      [5, 3, 3, 3, 'end'],
      [6, 0, 5, 0, 'end'],
      [6, 0, 5, 2, 'end'],
      [6, 0, 4, 1, 'end'],
      [6, 0, 5, 3, 'end'],
      [6, 1, 5, 2, 'start'],
      [7, 0, 6, 0, 'end'],
      [7, 0, 6, 1, 'end'],
      [8, 0, 7, 0, 'end'],
      [8, 1, 7, 0, 'end'],
    ],
  }
);

/* -------------------------------------------------------------------------- */
/* Rebind audit ids to the real owner (projects are built before the lookup)  */
/* -------------------------------------------------------------------------- */

function rebindOwner(obj, owner) {
  if (Array.isArray(obj)) {
    for (const item of obj) rebindOwner(item, owner);
    return;
  }
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (key === 'createdBy' || key === 'updatedBy' || key === 'by' || key === 'addedBy' || key === 'doneBy') obj[key] = owner.id;
    else if (key === 'createdByUsername' || key === 'updatedByUsername' || key === 'byUsername' || key === 'addedByUsername' || key === 'doneByUsername') obj[key] = owner.username;
    else rebindOwner(val, owner);
  }
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

const owner = await getOrCreateOwner();
const projects = [projectOne, projectTwo, projectThree];
rebindOwner(projects, owner);

const state = { version: 1, projects, removalLog: [] };

const del = await sbFetch(`${SUPABASE_URL}/rest/v1/books?name=eq.${encodeURIComponent(BOOK_NAME)}`, {
  method: 'DELETE',
  headers: svcHeaders,
});
if (!del.ok) throw new Error(`could not remove old copy: ${del.status} ${await del.text()}`);

const payload = {
  id: crypto.randomUUID(),
  name: BOOK_NAME,
  state,
  owner_id: owner.id,
  version: 1,
  created_at: BOOK_CREATED_AT,
  created_by: owner.id,
  created_by_username: owner.username,
  updated_at: BOOK_UPDATED_AT,
  updated_by: owner.id,
  updated_by_username: owner.username,
};
if (PUBLIC_DEMO) {
  payload.is_public = true;
  payload.is_demo = true;
}
const ins = await sbFetch(`${SUPABASE_URL}/rest/v1/books`, {
  method: 'POST',
  headers: { ...svcHeaders, Prefer: 'return=representation' },
  body: JSON.stringify(payload),
});
if (!ins.ok) throw new Error(`could not create example book: ${ins.status} ${await ins.text()}`);
const created = (await ins.json())[0];

console.log(`Owner: ${owner.username} <${owner.email}> (${owner.id})`);
console.log(`Created book “${BOOK_NAME}” (${created.id})`);
for (const p of projects) {
  const taskCount = p.rows.reduce((n, r) => n + Object.values(r.cells).filter((c) => c.value?.trim()).length, 0);
  const doneCount = p.rows.reduce((n, r) => n + Object.values(r.cells).filter((c) => c.value?.trim() && c.done).length, 0);
  const linkCount = p.rows.reduce((n, r) => n + Object.values(r.cells).reduce((m, c) => m + (c.predecessors?.length || 0), 0), 0);
  console.log(`  • ${p.name}: ${p.columns.length} columns, ${p.rows.length} rows, ${taskCount} tasks, ${doneCount} done, ${linkCount} predecessor links`);
}
