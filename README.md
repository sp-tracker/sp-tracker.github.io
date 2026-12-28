# Simultaneous Project Tracker

A lightweight localhost web app for running several projects side by side: a compact spreadsheet-style **schedule editor** on top and a horizontally scrollable **Gantt chart** / **Map view** underneath, connected by shared dates, ancestor chains and account-stamped audit history.

Dark, sharp-edged interface: near-black surfaces, a white accent, and saturated semi-transparent colors reserved only for project tabs and task columns.

Built as a zero-dependency app: plain HTML, CSS and JavaScript on the front, with two interchangeable backends:

- **Local mode (this folder):** Node's built-in HTTP server + built-in SQLite. No npm install, no build step, no external network requests. Everything (accounts, books, audit history) stays on this machine.
- **Cloud mode (optional):** the same `public/` folder runs as a static site on **GitHub Pages**, with **Supabase** providing sign-in (institution Google account or an ID + password issued by the owner), shared books, per-book view/edit permissions, and admin-managed accounts. The browser talks directly to Supabase — no Node server is needed online.

---

## Run it locally

Requirements: **Node.js 22.5 or newer** (uses the built-in `node:sqlite` module).

- **Windows shortcut:** double-click `start.cmd` — it starts the server and opens the browser.
- **Terminal:** from this folder run `node server.mjs` (or `npm start`), then open <http://localhost:4173>.
- **Different port:** set `PORT` before starting, e.g. `$env:PORT=4180; node server.mjs` (PowerShell).

Local hosts with a reachable Node server always use local mode. Add `?cloud=1` to the URL (e.g. <http://localhost:4173/?cloud=1>) to test cloud mode against your Supabase project from localhost. On any non-localhost host (such as GitHub Pages) the app uses cloud mode automatically.

---

## Cloud mode — GitHub Pages + Supabase

### How it works

- **Sign-in:** `CONTINUE WITH GOOGLE` uses Supabase Auth's Google provider (institution Google accounts). Or sign in with an **ID + password** issued from the **USERS** panel — those accounts live under a reserved internal email domain (`users.spt.local` by default, configurable in `app_settings`) so no real email is ever sent.
- **Books & permissions:** every book has an **owner** (creator) and can be shared with other accounts as **EDITOR** (can edit schedules/columns) or **VIEWER** (read-only). Owners can share by account ID or email — including an **email that has no account yet**: it is stored as a pending invite and becomes active automatically the first time that email signs in. In the share dialog, press **`Enter` or `Space`** in the “Account ID or email” field to add the person and keep the field focused for adding another. Only the owner can share, remove people/invites, or delete the book. Permissions are enforced in the database with Row Level Security, so they hold even if someone bypasses the UI.
- **Book URLs & link sharing:** every book has its own unique URL (`…/?book=<book-id>`), like a document link. Opening a book puts its link in the address bar, and **LINK** on each library card, **COPY LINK** in the book menu, and the **BOOK LINK** box in the share dialog all copy it. A link never grants access by itself: only the owner and the emails/accounts given access (or whose pending email invite is redeemed by signing in with that email) can open it. Opening a link while signed out asks you to sign in, then resumes directly to that book; opening a link with an account that has no access shows a **NO ACCESS** screen without exposing any book data (Row Level Security blocks the same read at the database level too). The public demo book's link opens the demo without an account.
- **Admins:** the first account that signs in becomes the workspace admin. Admins see the **USERS** button in the library: create ID + password accounts, reset passwords, promote/demote admins, delete accounts.
- **Live updates:** an open book checks for remote changes every few seconds and refreshes itself when idle (and not mid-edit); saves use optimistic version checks, so a simultaneous edit by someone else is reported instead of silently overwritten.
- **Public demo book:** the three-project **“Solar Rooftop Programme — Example”** book is public (`books.is_public` + `books.is_demo`, owned by `owner@email.com`). Every signed-in account sees it in its library with a **PUBLIC** badge, and the sign-in screen has an **OPEN PUBLIC DEMO** button that opens it without an account through the `get_public_demo()` RPC (exit with the **EXIT** button or **EXIT DEMO** in the book menu). No invites or shares are needed. **The demo is fully editable for anyone — guest or signed-in — but changes stay local to that visitor’s browser:** they are stored under `localStorage` key `spt.demoDraft.<bookId>`, the save chip reads **SAVED LOCALLY**, and nothing is sent to Supabase, so the shared demo stays unchanged for everyone else. Clearing site data resets the local copy. Direct saves to the demo from non-owners are still refused by the database.
- **Admins panel Edge Function:** creating ID accounts is done by the `admin-users` Supabase Edge Function (uses the service-role key, which never reaches the browser).

### One-time setup checklist

1. **Create a Supabase project** (free tier) at <https://supabase.com>. From **Project Settings → API**, copy the **Project URL** and the **anon / publishable** key.
2. **Fill in `public/config.js`** with `supabaseUrl` and `supabaseAnonKey`. (These two values are designed to be public. Never put the service-role/secret key there.)
3. **Create the database schema:** Supabase Dashboard → **SQL Editor** → new query → paste the whole of [`supabase/migrations/20261227000000_cloud_schema.sql`](supabase/migrations/20261227000000_cloud_schema.sql) → **Run**, then run the remaining migrations in [`supabase/migrations/`](supabase/migrations) in filename order (`email_invites`, `public_demo`, `rename_book`).  
   The scripts are idempotent (safe to re-run). Optional settings at the bottom of the schema file:
   - `allowed_email_domains` — restrict Google sign-ins to your institution's domain(s), e.g. `{your-institution.edu}`.
   - `id_email_domain` — reserved domain for issued IDs (default `users.spt.local`; keep it in sync with `idEmailDomain` in `public/config.js` if you change it).
4. **Deploy the admin Edge Function:** either
   - Dashboard → **Edge Functions** → **Deploy a new function** → name `admin-users` → paste [`supabase/functions/admin-users/index.ts`](supabase/functions/admin-users/index.ts) → Deploy (leave JWT verification on), **or**
   - CLI: `npx supabase functions deploy admin-users --project-ref <your-project-ref>` from this folder.
5. **Enable Google sign-in:** in Google Cloud Console create an **OAuth client ID (Web application)** and add `https://<project-ref>.supabase.co/auth/v1/callback` as an authorised redirect URI. In Supabase → **Authentication → Providers → Google**, enable it and paste the Client ID + Client Secret.  
   - For a Google Workspace institution, set the OAuth consent screen to **Internal** so only institution accounts can authorise.  
   - For extra safety, also set `allowed_email_domains` in step 3.
6. **Set redirect URLs:** Supabase → **Authentication → URL Configuration**: set **Site URL** to `https://<your-github-username>.github.io/<repo-name>/` and add it (and `http://localhost:4173/` if you want to test locally) to **Redirect URLs**.
7. **Publish on GitHub Pages:** push this folder to a GitHub repository, then repo **Settings → Pages → Build and deployment → Source: GitHub Actions**. The included workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) uploads `public/` on every push to `main`/`master`. (`.nojekyll` is already in `public/`.)
8. **First sign-in:** open the Pages URL and press **CONTINUE WITH GOOGLE** (or sign in with an existing ID). The first account becomes **ADMIN**. Use **USERS** to create ID accounts, and **SHARE** on a book card (or in the book menu) to add collaborators as `EDITOR` or `VIEWER`.

> **Note:** local SQLite books are separate from cloud books. Cloud starts empty — create books there with `+ NEW BOOK` (there is no automatic upload from `data/tracker.db`).
>
> **Seeding the example book:** `node scripts/create-cloud-example-book.mjs` creates (or replaces) the three-project **“Solar Rooftop Programme — Example”** book (52 tasks, multi-day events, ancestor links, a few completed tasks) owned by `OWNER_EMAIL` (default `sadmansajid@iut-dhaka.edu`). Add `PUBLIC_DEMO=1` (with the public-demo migration applied) to flag it as the public demo (editable locally per browser); e.g. `OWNER_EMAIL=owner@email.com PUBLIC_DEMO=1`. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the environment first; it never stores them.

Tech notes for cloud mode:

- The static app has no build step: `index.html` loads `config.js`, `cloud.js` (a tiny Supabase Auth + PostgREST client written with `fetch`) and `app.js`.
- Because GitHub Pages cannot set response headers, the strict CSP is repeated in a `<meta http-equiv="Content-Security-Policy">` tag and only opens `connect-src` to `https://*.supabase.co`.
- Supabase free projects pause after about a week of no activity; you get a warning email and can resume the project from the dashboard. A paid plan removes pausing. GitHub Pages itself is free for public repositories.

---

## First steps (local mode)

1. **Sign in / create account.** Accounts are local; the username plus a generated account ID (for example `U-6F6B4A`) is stamped on edits, links and removals. Passwords are salted and hashed with scrypt; sessions use an HttpOnly cookie.
2. **Choose a book.** Books are shared by every account on this machine, so different accounts can work in the same book and their IDs show up in its history. Each book also has its own URL (`…/?book=<book-id>`): the address bar updates when you open a book, and `LINK` / `COPY LINK` copies it. Create a book with `+ NEW BOOK`; it opens with a starter tab **Project 1**, three colored task columns and six empty rows.
3. **Use the tabs.** Every tab is a project in the active book.
   - Use `+` beside the tabs to add a project.
   - Double-click a tab name to rename it.
   - Drag the right edge of a tab left or right to resize it (96–480px, saved in the book state); double-click that edge to reset the tab to its default width. Viewers cannot resize tabs.
   - Hover a tab to see when and by which account ID it was created (plus last-edit info when it has been changed).
   - Click a tab's `⋮` menu to change its color, view its history, or remove it.
   - Click `×` on a tab to open the removal warning and removal log.
   - The `⋮` button at the far right opens the **book menu**: account ID, save status, copy link, **KEYBOARD SHORTCUTS** (a dialog listing every shortcut), share book for owners, removal log, back to books, log out. **Double-click the book name at the top of the menu to rename the book** (owners and editors in shared books; saves to the local database or Supabase and syncs to other open clients). On desktop it opens on hover; on touch it opens on tap. In the public demo, a rename stays in your browser's local demo draft.

---

## The editor (top panel)

- **Single compact table, no extra header strip.** Its bottom footer shows the project's start/end dates and row/task counts on the left, with the dimmed zoom controls pushed to the right. Editor task rows are 24px tall — compact like the tab bar.
- **Header row:** 26px tall (the tab bar above it is 28px). `DATE` with a borderless, centered `+` button that always appends an empty row **below all rows** and selects/focuses the new row's date button; each colored task column paired with its own narrow **`ENDS`** column; and the borderless **`+ TASK`** header button that adds a new task column at the far right. The `+` buttons in the right rail (one per row, with no text label) insert an empty row directly **below that row** — only the header `+ TASK` button adds a column. `ENDS` uses the same header text style and size as `DATE`.
- **Resizable columns:** drag the right edge of the `DATE`, any task column or any `ENDS` header to resize it (a faint line previews the edge; the cursor becomes a horizontal resize arrow). `DATE` can shrink down to 100px; all `ENDS` columns share a narrower width (78–98px, always less than `DATE`). Widths are saved per project inside the book.
- **Rows (24px):** clicking a `DATE` cell (or its `ENDS` cell) selects it and opens the dark calendar popover straight away; there is no manual date typing and no separate calendar icon. Dates display as **`dd.mm.yy`** (for example `04.01.27`) followed by the three-letter weekday (`MON`, `SAT`, …); there is no separate Day column. `ENDS` dates use the same `dd.mm.yy WED` format and muted weekday styling as the `DATE` column. The `×` beside each date deletes that row (confirmation when the row contains tasks). The calendar's `CLEAR` button removes a date and leaves named tasks in place as undated.
- **Multi-day events (`ENDS`):** every task column has an `ENDS` column beside it. A blank `—` means the event finishes on the same day as the row's `DATE`; click it to pick a later end date in a calendar (`PICK END DATE`). End dates cannot be earlier than the start date. Clearing the task, the row date, `CLEAR` in the end-date calendar, or picking the start date again returns the event to single-day. Rescheduling a row moves its events' end dates by the same offset.
- **Task columns:** columns are numbered automatically from left to right — `TASK 1`, `TASK 2`, `TASK 3`, … (older custom column names are replaced automatically, and columns are renumbered after deletion). Only the cells hold task/event names. Each column has its own saturated, semi-transparent color; its `⋮` menu lets you change the color, expand its edit history, or delete it. The **`+ TASK`** button in the header (or `Shift+C`) appends the next numbered task column together with its `ENDS` column; the `+` cells in the row rail add rows instead (see above).
- **Task cells:** clicking any editor cell selects it (a white ring marks the selection). Like a spreadsheet, **typing any letter, number or symbol on a selected task cell starts editing immediately**, replacing the old value with the typed character. **Press `Enter` or double-click** to edit an existing value in place. While editing a task, type the name and press `Enter` to commit it and move the selection to the same column in the row below; when the cell is in the **last row**, committing with `Enter` (or pressing `↓` on the last row) creates a new empty row and selects the matching cell in it. Clicking away also commits; `Escape` leaves edit mode. Clicking a populated task cell also highlights its corresponding bar in the Gantt chart and scrolls the chart to keep that bar in view. Hovering a task cell shows its audit details and the names of its current ancestors. The `⋮` button in each cell opens the **Event / Ancestors & History** panel.
- **Spreadsheet navigation:** with a cell selected, use the **arrow keys** to move to adjacent cells — `←`/`→` step across the row through `DATE`, `TASK n` and its `ENDS` cell (wrapping to the previous/next row at the ends), and `↑`/`↓` move between rows in the same column; pressing `↓` in the last row appends a new empty row and selects the cell directly below. `Enter` on a selected task cell enters edit mode; after navigating to a `DATE` or `ENDS` cell with the arrow keys, `Enter` opens its calendar. `Escape` or clicking empty space clears the selection. A second tap on a task cell opens its editor on touch screens.
- **Excel-style range selection & copy/paste:** drag across editor cells (`DATE`, task cells, `ENDS`) to select a rectangular range; the cell where the drag started stays the active anchor and the other selected cells get a tinted overlay/border. Press **`Ctrl+C`** (`⌘C` on macOS) to copy the range, select a destination cell (in the same project, another project tab, or across books), and press **`Ctrl+V`** (`⌘V`) to paste it starting at the active cell. Copying/selecting works read-only; pasting requires edit access.
  - Pasting fills the same relative rectangle. If it runs past the last row or task column, the destination automatically adds the rows/task columns it needs.
  - Task names, multi-day spans (kept relative to the destination row's date) and ancestor links between copied cells are copied; internal ancestor links are remapped to the pasted cells. External ancestor links are kept only when pasting within the same project and dropped across projects. Pasted tasks are active (not done).
  - If the copy includes (and is pasted onto) the `DATE` column, those row dates are copied too. When only task cells are copied into empty destination rows that have no date yet, the source rows' dates are copied as a fallback; existing destination row dates are kept.
  - Copying an empty cell and pasting it clears the destination cell, including removing ancestor links that pointed to it. Ctrl+C/Ctrl+V inside a cell being edited or another text field keep normal text copy/paste behavior.
- **Cut, delete and undo (`Ctrl+X`, `Ctrl+Z`, `Delete` / `Backspace`):**
  - **`Ctrl+X`** (`⌘X`) cuts the selected cell or range: copies it to the same clipboard and clears the source cells, ready for `Ctrl+V` in another project or empty space. Undo restores the cut source.
  - Pressing **`Delete`** or **`Backspace`** while a cell (or dragged range) is selected removes its contents: task cells are cleared (with their end date, done state and ancestor links, cleaning up links that pointed to them), `ENDS` cells lose their end date, and a `DATE` cell clears that row's date (ending multi-day spans). Selection stays on the cleared cells. Inside a cell being edited or another text field, `Delete`/`Backspace` keeps normal text editing behavior.
  - **`Ctrl+Z`** (`⌘Z`) undoes the last change in the active book (up to 50 steps in a session): cell text edits, date/end-date changes and reschedules, done/reopen toggles, ancestor link changes, copy/paste/cut/delete, adding or deleting rows, columns and projects, color changes, and tab rename/resize. Undo is disabled for read-only viewers, and native text undo still works while editing inside a text field. Opening or reloading a book starts a fresh undo history.
- **Keyboard shortcuts (not while typing in a cell):** `Alt+N` inserts a new row below the selected row; `Shift+C` adds a new task column at the right of all columns; `Alt+M` opens the selected task cell's `⋮` event menu; `Alt+A` opens the separate **Ancestor Manager** panel; `Ctrl+C` / `Ctrl+X` / `Ctrl+V` copy, cut and paste the selected cell range; `Ctrl+Z` undoes the last change; `Delete` / `Backspace` clears the selected cell(s). Shortcuts keep working on the selected task cell even after locating it from a Gantt or Map bar. The full list is also available from **KEYBOARD SHORTCUTS** in the book menu (`⋮` in the tab bar).
- **Mark as done:** in the event panel, tick **MARK AS DONE** to mark a named task complete. Completed cells show a green check mark, strikethrough text and a faint diagonal hatch in the editor; their Gantt bars become dashed, hatched and dimmed with a `✓` (the label rows get a `✓` and strikethrough too). Tooltips show `✓ DONE` with who/when, the event history records `MARKED DONE` / `REOPENED`, and the editor footer counts completed tasks (`… · N DONE`). Unticking reopens the task; clearing its name resets the status. Viewers see the status read-only; editors/admins can toggle it.
- **Audit tooltips:** hover a date cell, `ENDS` cell, task cell, column header, tab or tab close control to see when and by which account it was last edited/created.
- **Zoom & fit:** `−`, slider, `+`, **FULL LENGTH** (scales the table so every row fits inside the editor panel), **FULL WIDTH** (scales the table so every column fits across the panel), and a `100%` button that resets the editor zoom to exactly 100%. Status footer is flush with the panel edge and controls fill its height. **Click the zoom percentage** (e.g. `100%`) to type any zoom value directly — `Enter`/blur applies it, `Escape` cancels, and out-of-range values clamp to 10%–250%.

### Rescheduling rules (row-based)

All tasks in a row share that row's date. Changing a dated row that contains tasks asks how far to propagate the change (only inside the active project):

- **This task + successors** — moves this row and every row reachable through ancestor links by the same day offset. Because dates belong to rows, all tasks sitting in a moved successor row move with it, and their successors follow.
- **This task + later tasks** — moves this row plus every dated row in this project that already has tasks on a later date, by the same offset. Other projects/tabs are never touched.
- Rows without a date are not shifted, and giving a never-dated row its first date moves only that row. `Cancel`/`Escape` reverts the preview.

### Ancestors and event history (Event panel)

Clicking a task cell's `⋮` button (or pressing `Alt+M` for the selected cell) opens the **Event menu** (cell menu). It shows the event's task context, mark-as-done, the ancestor count with a **MANAGE ANCESTORS** button, and its **Event History** — there is no separate ancestor history section. Press **Enter** to exit the cell menu. Ancestor management is not embedded in this menu; the button (or `Alt+A`) opens the separate **Ancestor Manager** panel, and the event menu closes when it opens.

- **Ancestor Manager panel:** opened from the event menu's **MANAGE ANCESTORS** button or with `Alt+A` for the selected task cell. At the top it lists the **selected ancestors** for that event with their `START DATE` / `END DATE` tag and a `×` remove button for each. Below that is a searchable checklist of eligible events in the same project (column, task name, row, start date and end date) — only named events **on or before the target event's date** can be chosen (same-date events are allowed in any column/row), and circular links are rejected. Each candidate has a **`START` / `END`** date toggle, so a link can use either the ancestor's start date or its end date. Type in the search bar to filter the list; tick **one or several**, choose the date option for each, then press **Enter** to accept them and close the panel, or use **ADD SELECTED**; `CLOSE` closes the panel. **Enter** closes the Ancestor Manager (accepting any ticked candidates first when possible), and clicking empty space also closes it. While the panel is open, you can also click an eligible task cell directly — the event is added as an ancestor with the START date, the manager stays open, and the new ancestor immediately appears in the selected list above (while disappearing from the candidates); other cells do nothing and do not close it. Drag the panel by its header or target context bar to reposition it; it can be dragged down past the bottom of the viewport so only its top bar remains visible, freeing editor space (drag it back up the same way). The inner candidate list chains scrolling to the whole panel when it reaches its top or bottom edge.
- Each event keeps one combined history: created, renamed, cleared, end-date changes, reschedules/date clears, and ancestor adds/removes (including links removed when another event is cleared or a row/column is deleted). Every entry has a time, username and account ID. Menu histories (task columns, project tabs and events opened from their `⋮` menus) start collapsed by default behind a `SHOW … HISTORY ENTRIES` button.
- Older ancestor-only history entries and older empty history records are migrated into event history automatically when a book is opened. The panel also shows the event's task name, project/column/row/date context, ancestors and combined history, so it works on mobile where hover tooltips are disabled.

---

## The Gantt chart (bottom panel)

- Dates along the horizontal axis are **only the dates that actually contain an event** — empty days between events are omitted. Scheduled events run down the vertical axis, ordered by start date. The chart starts right below the splitter — there is no extra title strip — and the viewing/zoom controls live in the dimmed bottom footer.
- **No empty date columns:** a date appears only when at least one included event is scheduled on it. A single-day event fills its one column with a small inset block; a multi-day event (start → `ENDS`) spans every calendar day in its range with the same small gap on both sides (start and end columns). No leading/trailing padding dates are added. No day is highlighted as “today” and no vertical today line is drawn across the chart.
- **View modes** in the footer (or mobile control sheet):
  - `TAB` — with no extra projects selected, follows the active project tab. Use the `+` chip to add more projects (like adding browser tabs); added projects appear as removable `×` chips. **Once multiple projects are selected, that multi-project chart stays pinned** even when you click other editor tabs — tab clicks only change the project shown in the editor. Remove chips with `×` to change the selection; when closing chips leaves a single project, that remaining project also becomes the active top tab (and the editor switches to it). With a single project the chart follows the active tab again. One shown project uses column colors; two or more use tab colors.
  - `ALL` — every project in the book (tab colors whenever more than one exists).
- **Resizable label column and lanes:**
  - Drag the divider on the right edge of the `TASK / DATE` header (or the divider beside the task labels) left/right to resize the task-label column. The width is remembered in the browser.
  - Drag the bottom edge of any task-label row up/down to resize that horizontal lane individually. Default lane height is 30px; resizing is remembered per book in the browser. Bars sit vertically centered in their lane. Newly added task cells inherit the typical current lane height (for example after **FULL LENGTH**), so a new Gantt row does not appear taller than the rest.
  - **FULL LENGTH** fits every task lane inside the chart panel height by proportionally adjusting lane heights (down to the 20px minimum).
- **Zoom (horizontal only):** `−`, slider, `+`, **FULL WIDTH** (fits all active date columns across the chart panel width, including long schedules), and a `100%` button that resets the chart zoom to 100% (slider range 1%–300%). The `+` / `−` buttons step to the next / previous multiple of 10% (for example `84%` + → `90%`, `84%` − → `80%`), and the same stepping applies to the editor zoom buttons. Zooming changes the **width** of the date columns, bars/blocks and month bands only. Bar height and lane height never grow or shrink with zoom, just like a video-editor timeline. **FULL LENGTH** scales only lane heights (down to the 20px minimum) without changing the horizontal zoom. Gantt opens at 100%. **Click the zoom percentage** to type any zoom value directly (`Enter`/blur applies, `Escape` cancels, clamped to 1%–300%).
- **Row labels:** chart task labels are a single line (column/project context + event name). Dates are not repeated under tasks; dates and date ranges live in tooltips.
- **Colors:** the Gantt uses the same saturated semi-transparent palette as the editor and tabs (bars, row swatches and labels). Older saved hex values are upgraded in the chart model too, so the chart can never lag behind the editor/tabs palette.
- **Bar tooltips:** hover any bar or task-label row for the event, project/column, start/end date (multi-day events show the range and day count), direct ancestors, direct successors, cross-project start-date collisions and ancestor count. Editor task cells also list their ancestors on hover.
- **Click a bar or a cell to link them:** clicking/tapping a bar highlights the matching task cell in the editor and scrolls it into view (switching project tab if needed). Clicking/focusing a task cell in the editor also highlights and reveals its Gantt bar. The linked bar gets a white selected ring.
- **Clear selection:** click empty space (anywhere outside the highlighted cell/bar) or press `Escape` to clear the highlight.
- **Splitter:** drag the divider between the editor and Gantt to resize both panels (or focus it and use `↑` / `↓`, `Home` / `End`). The divider is a thin strip with the same separator line as the tab bar and no visible grip. Its position is remembered in the browser.

### Map view (Ancestor map)

In the **editor's status bar** — between the project stats on the left and the zoom controls on the right — the **GANTT** and **MAP** tabs switch between the timeline chart and an ancestor/dependency map (on touch/narrow screens, where the status bar is hidden, the same tabs appear inside the editor and bottom-panel control sheets). The Gantt tab is unchanged.

- **Rooted rows:** every named event with no ancestors starts its own row. Its followers (events that list it as an ancestor) follow horizontally to the right as colored bars, using column colors for a single project and project-tab colors when two or more projects are shown.
- **TASK 1 rows:** every event in a project's first task column (`TASK 1`) also gets its own row, even when it has ancestors. Such an event still appears after its ancestor in the ancestor's row (so it is listed as a follower there) **and** starts its own row with its followers after it.
- **Dates inside the bars:** each bar shows its event date in `dd.mm.yy` format after the task name; multi-day events show the range (`11.01.27 → 13.01.27`), and undated events show `NO DATE`. Dates stay visible while the task name truncates when the bar reaches its maximum width.
- **Multiple followers:** when an event has several followers they are listed one after another horizontally in its branch, depth-first by date.
- **Multiple ancestors:** an event with more than one ancestor appears once after each ancestor branch, so shared events repeat along every route that reaches them.
- **Colors and done state:** bars use the same saturated semi-transparent palette as the editor and Gantt; completed events are hatched, dimmed and struck through.
- **Map status bar:** the bottom panel keeps a footer status bar in Map view, matching the Gantt one. On the left it has the same `TAB`/`ALL` project view switch and project chips (`+` to add projects) that control which projects appear in the map; on the right it has map zoom controls: editable `ZOOM` percentage, `−` / slider / `+` (1%–300%), `FULL LENGTH` (scales the map so every row fits the panel height), `FULL WIDTH` (scales it so the widest row fits across the panel width), and `100%` reset. Zooming scales bars, dates, text and gaps uniformly.
- **Linked selection:** clicking/tapping a Map bar selects and scrolls to the matching editor cell (switching project tabs if needed) and highlights **every** on-map occurrence of that event. Selecting a task cell in the editor highlights its Map bars in return. Clicking empty space or pressing `Escape` clears the highlight.
- **Empty states:** when there are no projects, no projects are selected, or no named tasks exist yet, the Map shows a short hint instead of rows.

## Tabs, collisions and removals

- **Cross-tab date collisions:** when a named task in one project shares its row date with any named task in another project of the same book, a bare warning triangle appears beside the task cell, and the same warning triangle is shown on the task's Gantt bar. Hover the triangle (or click/tap to pin) to see the other project/tab and task names. Only the date matters; both sides get warnings.
- **Removing a tab:** `×` on a tab opens a warning dialog. The left side explains what will be deleted; the right side shows the book's removal log (time, username, account ID, row/task/column counts). Confirming deletes the tab and appends a new log entry.
- **Removal drawer:** the `REMOVAL LOG` entry in the book menu opens the full removal history for the current book at any time.
- **Books library:** book cards show project/task counts, project color chips and the last editor; each card has **LINK** to copy its unique `?book=<id>` URL, an owner sees **SHARE** to manage who can open it, and the small `×` deletes a whole book after confirmation. Workspaces can be emptied of projects and restarted with `+ NEW PROJECT TAB`.
- **Search (Ctrl+K):** on the library page and in the editor there is a magnifier **icon** (no permanent search bar). Click it, or press `Ctrl+K` (`⌘K` on macOS), to open the search menu. In the library it finds books and opens the chosen one; in the editor it finds project tabs and any task in the current book (matching project, column, task name, date, or “done”), so choosing a task switches tab if needed, selects the cell and highlights its Gantt bar. Use `↑`/`↓` to move through results and `Enter` to open; `Esc` closes.
- **Theme toggle (dark / light):** in the editor it sits in the tab bar just left of the book menu (`⋮`), with matching icons in the library header and on the sign-in screen. It starts from your system colour scheme and remembers your chosen theme (`localStorage` key `spt.theme`) for future visits.

## Mobile layout

At 760px wide and below:

- Tabs stay in a single compact row at the top (back button, tabs, `+`, and the `⋮` book menu — no second utility line). The book menu opens on tap.
- Both desktop status footers are hidden. Each panel gets a floating `⋮` button that opens a dark floating control sheet with the project start/end range, row/task counts, dimmed zoom controls, `FULL LENGTH`, `FULL WIDTH`, and `100%` (the controls wrap into compact rows on narrow screens); the Gantt sheet also holds the view modes and project chips. Tapping a zoom percentage in the sheet lets you type any zoom value.
- **No hover menus:** mouse-hover tooltips and hover-only menus are disabled on touch/mobile. Tapping shows what is needed instead — tap a Gantt axis row or disabled `ENDS` cell to pin its info tooltip (tap again or elsewhere to dismiss), tap the active tab to pin its audit info, and tap a Gantt bar to locate the event and pin its details. Tapping a task's `⋮` button opens the Event / Ancestors & Event History bottom sheet.
- Dropdowns, the start/end calendar pickers, the reschedule prompt, the ancestor panel and the item menus open as bottom sheets. The removal warning stacks its log below the warning text.
- Tapping a Gantt bar switches tab if needed and scrolls/highlights the matching editor cell just like desktop. Column, `ENDS`, label-column and lane resize handles work with touch drag as well.

---

## Persistence and behaviour notes

- **Storage (local mode):** `data/tracker.db` (SQLite, WAL mode) holds `users`, `sessions` and `books` (full book state as JSON). Saves are debounced, queued, reflected by the menu save state (`SAVED / UNSAVED / SAVING… / SAVE FAILED · RETRY`), and flushed when leaving a book or closing the page.
- **Storage (cloud mode):** Supabase Postgres tables `profiles`, `books` (state JSONB + integer `version`) and `book_members`; sessions are Supabase Auth sessions stored in the browser's `localStorage` and refreshed automatically. The save indicator additionally shows `VIEW ONLY` when you have viewer access.
- **Browser-stored layout:** the horizontal splitter position, the Gantt task-label column width, per-book Gantt lane heights (including `FULL LENGTH` changes), the chosen theme and local edits to the public demo live in `localStorage` (`spt.splitFrac`, `spt.ganttAxisW`, `spt.ganttRows.<bookId>`, `spt.theme`, `spt.demoDraft.<bookId>`). Editor column widths (including `DATE` and shared `ENDS` width) and event end dates are part of the saved book state.
- **Accounts (local mode) are identity, not privacy:** this is one shared local workspace. Any signed-in account can open any book; ideal for one machine used by a small team. There is no admin role locally.
- **Accounts (cloud mode) carry per-book permissions:** owners manage sharing (`EDITOR` = full editing, `VIEWER` = read-only UI + database-enforced save refusal); workspace admins manage ID accounts. Self sign-up is not offered in the UI — people either use Google or receive an issued ID and password. Book links (`?book=<id>`) carry only the book's unique id — opening one still requires signing in with the owner's email or an email/account that has been granted access; a pending email invite is redeemed automatically on that email's first sign-in. Direct database reads for unshared accounts return nothing, so the URL alone cannot reveal or open a private book. If a shared link is opened while signed out, the app remembers the target book across the Google sign-in redirect and opens it after sign-in.
- **Concurrent editing:** state is saved as whole-book snapshots. Local mode assumes one editor per book at a time. Cloud mode adds optimistic version checks: a save based on an outdated copy is rejected (with a message to reopen the book), and an open book that is idle refreshes automatically when someone else saves.
- **Audit history** is stored inside each book: project history (created/renamed/recolored), column history (created/renamed/recolored), combined event history per task cell (edit/reschedule/end-date/ancestor changes), and the removal log per book. Timestamps display in the browser's local time.
- **Palette upgrades:** the palette uses richer, saturated colors with the same semi-transparent overlays as before. Older saved books using a previous muted palette are mapped to the current colors automatically when opened in the editor, tabs and Gantt chart; the upgraded colors and histories save on the next edit.
- **Backup:** stop the server and copy `data/tracker.db` (plus the `-wal`/`-shm` files if present while running).
- **Reset everything:** stop the server and delete the `data` folder.
- **Demo book:** the `UHPC Casting — Demo` book contains two populated casting-schedule projects (`1st Casting — Matrix` and `Round 2 — UHPC`) with ancestor links. Regenerate it at any time with `node scripts/create-demo-book.mjs` (an account must already exist).

## Folder layout

```text
Simultaneous Project Tracker/
├─ server.mjs            HTTP server, auth/session API, SQLite persistence, static files (local mode)
├─ public/               static site: served locally AND deployed to GitHub Pages as-is
│  ├─ index.html         page shell: auth, library, app workspace, global layers
│  ├─ styles.css         cool dark / white accent design system + responsive rules
│  ├─ app.js             state, rendering, editor, Gantt, history, popovers, modals
│  ├─ cloud.js           minimal Supabase Auth + PostgREST client (cloud mode)
│  ├─ config.js          Supabase URL + anon/publishable key (fill in for cloud mode)
│  ├─ favicon.svg
│  └─ .nojekyll          tells GitHub Pages to serve files untouched
├─ supabase/
│  ├─ migrations/20261227000000_cloud_schema.sql   tables, RLS, RPCs, auth trigger
│  ├─ migrations/20261227010000_email_invites.sql  pending email invites for book sharing
│  ├─ migrations/20261227020000_public_demo.sql    public/demo book flag + anonymous get_public_demo()
│  ├─ migrations/20261227030000_rename_book.sql    owner/editor rename_book() RPC (bumps version)
│  ├─ functions/admin-users/index.ts               admin Edge Function (issued ID accounts)
│  └─ config.toml        Supabase CLI project config for the function
├─ .github/workflows/deploy-pages.yml   deploys public/ to GitHub Pages on push
├─ data/                 local runtime: tracker.db (existing books are kept; git-ignored)
├─ scripts/
│  ├─ create-demo-book.mjs          recreates the local “UHPC Casting — Demo” book
│  └─ create-cloud-example-book.mjs seeds the cloud “Solar Rooftop Programme — Example” book
├─ start.cmd             double-click launcher (starts server + opens browser)
├─ package.json          metadata + `npm start`; zero dependencies
└─ README.md
```
