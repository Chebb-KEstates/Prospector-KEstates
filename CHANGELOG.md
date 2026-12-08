# Changelog

Every release of Prospector, newest first. This file is updated **in the same
commit** as the change it describes — see
[docs/PROSPECTOR-HANDBOOK.md](docs/PROSPECTOR-HANDBOOK.md) § "Versioning & releases".

Each entry is grouped by type so the impact is obvious at a glance:

- **Added** — a new capability.
- **Changed** — a change to existing behaviour (no data lost).
- **Fixed** — a bug fix.
- **Security** — anything touching auth, masking, the audit trail or access control.
- **Data** — anything that touches stored data (a migration, a dedupe, an import
  rule). These get extra scrutiny; nothing here may lose a user's work.

Version numbers are `MAJOR.MINOR.PATCH` (semantic versioning). See the handbook
for what each part means for Prospector.

---

## [4.8.2] — 2026-12-08

### Fixed
- **Login on the live site: "The server sent something unreadable."** The 4.8.1
  deploy steps built the frontend with an empty API address, but
  owners-crm.kestates.ae serves the app as static files with no `/api` route, so
  every API call got the app's own page back. The API address now lives in
  `.env.production`, so a plain `npm run build` always points at the backend.
  Phones still work, because the session travels as a header (4.8.1).
- If the app is ever pointed at an address that isn't the API, it now says
  so plainly instead of "something unreadable".

## [4.8.1] — 2026-12-07

### Fixed
- **Phones: signing in no longer bounces back to the login screen.** On iPhone
  (Safari, and Chrome on iPhone) and some Android phones the browser refused the
  session cookie: login worked, the dashboard showed for a second, and the first
  data request came back "signed out". The app now keeps the session token it
  gets at login and sends it with every request (`Authorization: Bearer`), so it
  works whatever the browser's cookie policy. The cookie still works where allowed.
- **Office-locked users outside the office** are now refused at the login screen
  with the reason ("can only be used on the office network…"), instead of
  getting in and being thrown out a second later with no explanation.
- **Behind the one-address frontend server, the backend saw every user as
  127.0.0.1.** It now trusts a proxy on the same machine, so the office lock and
  the rate limits see the real address.
- When the app signs you out, the login screen now says why.

### Security
- The session token is now also held in the browser's localStorage (needed for
  the phones above). Signing out clears it and ends the session on the server.
  CSRF checks are unchanged.

## [4.8.0] — 2026-12-07

### Added
- **Search by phone number, word by word.** The unit search now splits what you
  type on spaces, and every word must be found somewhere: "sidra 130" or
  "130 sidra" both find unit 130 in Sidra. A phone number is found however it's
  typed (+971 50 446 5708, 0504465708, 504465708), on any of the owner's
  numbers. Short numbers such as a unit number don't match phones. Phone and
  owner aren't searchable where owner details are hidden. The leads search
  follows the same rules.
- **Search is kept between lists.** What you type stays when you switch between
  All units, My units and the Pool, for as long as the tab is open.
- **Red dots on new units.** In My units, a unit assigned to you in the last 14
  days that you haven't opened yet shows a red dot and a bold name, and the
  header says "N new — not opened yet". Each dot goes as soon as you open that
  unit, from the list, "Next property" or a notification.
- **Resizable columns on every table.** Drag a column header's right edge to
  resize it. Each table remembers its widths in that browser. Double-click the
  edge to go back to the automatic width. Dragging never sorts the column.
- **One-address production setup** (`serve-frontend.js`,
  `ecosystem.production.config.js`). The built app and its API are served from
  the same address, so the login cookie is first-party. Safari, and every
  browser on iPhone and iPad (Chrome included), block it when the API is on
  another site, which signed users straight back out.

### Changed
- **Send to pool and Reclaim act on the chosen units only.** The owner's other
  units in the same area now stay where they are. The automatic stage
  follow-up reclaim still returns an owner's whole group together.
- **A notification about a unit is read when you tap "Open unit"**, not when
  you close the panel, so a unit you haven't looked at stays highlighted.
  Notifications without a unit are still marked read on closing the panel.
- Older browsers are supported by the development build too, and pop-ups fit
  screens narrower than 320px.

### Fixed
- **Approving a request granted nothing ("Granted 0 of 1") and the unit showed
  "Assigned" with nobody holding it.** Since anyone may log calls (open view),
  logging "Interested" on a **pool** unit moved it into the portfolio with no
  holder. It had left the pool, so no request for it could be approved. A call
  on a unit nobody holds now records the outcome and keeps the unit in the pool;
  "Not interested" and "Do not call" still apply.
- The compiled backend (`npm run build` + `node dist/...`) now finds
  `server/.env`.

### Data
- **Repair, automatic.** The housekeeping sweep, which runs at every start and
  every 15 minutes, returns any unit marked held with nobody holding it to the
  pool. Each repaired unit gets a "Back in the pool — a call had moved it out of
  the pool with nobody holding it" line in its history. Their requests can then
  be approved. No migration needed.

## [4.7.0] — 2026-11-09

### Added
- **Review updates before they're saved.** When an import matches units that
  already exist and would change them, a popup lists every one of those units,
  field by field, with Previous → New. Untick a unit to leave it exactly as it
  is. Unticked units aren't written at all: their values, data set and
  timestamps stay the same, and nothing goes into their history. Ticked units
  are overwritten and new units are added as before. You can filter the list
  by text or by changed field, tick or untick everything shown, and reopen it
  from the summary card. This works for "Update existing data" and for new
  imports that match existing units.
- **Sizes in sqm.** The column-mapping dropdown has two new choices: "Built-up
  area (sq m)" and "Plot area (sq m)". A column mapped as sqm is converted on
  import and saved as sqft. Headers that say sqm or m² are detected
  automatically.
- **Both units everywhere.** Sizes now display as "1,076 sqft / 100 sqm" in
  the tables, the record, the dialer and the drill-downs.
- **Send to pool.** A broker can hand back units assigned to them: from the
  record ("Send to pool" next to "Assigned to you"), or in bulk by ticking rows
  in Database → My units. The owner's other units in the same area that they
  hold go back too. Do-not-call units stay where they are. This shows in the
  unit history as "Sent back to the pool by …". If any selected unit belongs
  to someone else, nothing is sent back.
- **"New units assigned to you" notification.** A broker gets one notice per
  assignment, from a manager's Assign or from an approved request or take-over.
  "Open unit" opens the first unit that was picked.
- **Dismiss notifications.** Each notification has a × that removes it for
  good. It doesn't come back after a reload.

### Changed
- **Every unit column sorts A–Z on the server, with blanks last** in both
  directions. Text sorts ignore case. State, outcome and stage sort by the
  label you see, not by internal order; a stage of "None" counts as blank.
  Notes, Assigned to, and the extra number columns (Mobile 2 …) can now be
  sorted.

### Fixed
- **Descending sort never worked from the tables.** The request builder dropped
  `asc=false`, so every Z–A click came back A–Z. This affected units and leads.
- **Sorting by an uploaded column with a space in its header** (e.g. "Unit
  code") failed on the server. The column name is now handled correctly.

### Database
- Migration `022_notification_dismiss` adds `notifications.dismissed_at`.
  Dismissing hides a notification without deleting it, because the stage
  follow-up sweep still reads the 24-hour reminder to time its reclaim.

---

## [4.6.0] — 2026-11-03

### Added
- **Master Search: upload many files at once.** "Upload files" now takes a
  multi-file selection. The files go into a queue and upload **one at a time**,
  so a selection of hundreds doesn't flood the server or the browser. A progress panel shows
  each file (Waiting / Uploading / Loaded / Skipped / Failed) and a progress bar.
  You can keep adding files while a batch is running, or stop it after the current
  file. The queue keeps going if you switch to another page, and the browser
  asks before you close the tab mid-batch.
- Files are checked before uploading: a wrong type, an Excel lock file (`~$…`), an empty
  file, or a name that is already loaded or already queued is skipped with a reason.
- One bad file fails on its own and the rest carry on. A busy server (429) is
  waited out and retried. A network drop or server error is retried 3 times. A
  lost session stops the queue.

### Changed
- The Master Search upload rate limit went from 20 to 300 per 5 minutes, so a big batch
  isn't cut off part-way.

## [4.5.0] — 2026-11-03

### Added
- **Master Search** — a new sidebar item for brokers and managers. One search
  bar over every row of every uploaded spreadsheet.
  - **How it matches:** a row matches when it contains all the words you type,
    in any column, ignoring case. Each result shows its source (file › sheet ›
    row number) and its columns, with your words highlighted. Up to 500 rows are
    shown, with the exact total.
  - **Everyone** can search.
  - **Admins** (the "Import & delete data" permission) also get a **Files**
    panel: upload an Excel (.xlsx, .xls, .xlsm) or CSV file, **download the
    original** exactly as uploaded, or **delete** a file together with every row
    read from it.
  - **Duplicate names:** a file with the same name as one already loaded is
    refused (delete the old one first), so rows never appear twice.
  - **How files are read:** every sheet is read, and the first non-empty row is
    the column names. Blank or repeated headers get unique names, empty rows and
    cells are skipped, and CSVs are read as UTF-8 (Arabic text survives).
  - **Audit:** searches, uploads, downloads and deletes are all written to the
    audit trail. "search" is a new action in the audit filter.
- Replaces the stand-alone "Excel Search" prototype. Its Reload button is gone,
  because files are read once, on upload.

### Data
- **Migration 021** adds `search_files` (each original file's bytes, name,
  sheets, row count, uploader) and `search_rows` (one row per spreadsheet row,
  with its source file id and name, sheet, Excel row number and cells). Files
  live in the database, never on disk. Deleting a file removes its rows.
  Additive: nothing else changes. **Run `npm run migrate` (in `server/`) before
  starting the server.**

---

## [4.4.0] — 2026-10-23

### Added
- **24 hours' notice before a stage follow-up reclaim.** A broker gets a
  notification ("Eden · 101 goes back to the pool in 24 hours", with why and
  what to do) 24 hours before one of their units would go back to the pool for
  lack of calls. **A unit is never reclaimed without a reminder at least 24 hours
  old** for the current idle period. A unit that is already overdue when first
  seen (the first run after deploying, or a limit lowered in Settings) is warned
  then and goes back no sooner than 24 hours later. Any call, stage change or new
  assignment cancels the reminder; if the unit lapses again, a fresh one goes
  out. One reminder per unit per idle period, sent to the unit's current broker.
- **Notifications** in the broker sidebar, with an unread badge. It opens a list
  where each reminder has **Open unit**. It refreshes every minute and after
  your own changes; notices are marked read when you close the list or open a
  unit.
- `npm run diagnose:stages` now also lists which brokers would be warned.

### Changed
- The broker sidebar no longer shows **Pool**. The page is still there (Home →
  "Browse pool").
- The broker Database chip **All** is now **My units**.

### Data
- **Migration 020** adds the `notifications` table. Additive: nothing else
  changes. **Run `npm run migrate` (in `server/`) before starting the server.**

---

## [4.3.0] — 2026-10-22

### Added
- **Stage follow-up.** An **assigned** unit in **Prospecting**, **Market
  appraisal** or **Listed offline** goes back to the pool (unassigned) when its
  broker hasn't logged a call on it for **30 / 14 / 7 days**. "Logged a call"
  means any call result they saved, with or without feedback text. Calls by
  anyone else (other brokers, managers) don't count.
  - **When the clock starts:** the latest of the broker's last call, the day the
    unit entered its current stage, and the day it was assigned to them. Moving
    a unit to the next stage, or taking it over, gives a full fresh window.
  - **What's never touched:** units in None or Listed online, pooled units and
    do-not-call units.
  - **Owner groups:** like every reclaim, an owner's same-area units go back
    together. A call on any of them keeps them all.
  - **What stays the same:** the unit keeps its stage. Its journal reads
    "Auto Reclaimed — no call logged by X for N days in <stage>", with System
    as the actor.
  - **Schedule:** checked at server start and every 15 minutes with the other
    housekeeping. Each unit is re-checked under a row lock just before it's
    taken, so a call logged a moment earlier wins.
- **Settings → Stage follow-up:** the three limits are adjustable, and 0
  switches that stage's rule off.
- **`npm run diagnose:stages`** (in `server/`): a read-only preview of which
  units the next sweep would reclaim, and why.

### Data
- **Migration 019** adds the three settings (30 / 14 / 7). Additive: no unit
  changes in the migration. **The rule starts working as soon as the new server
  starts**, so run `npm run diagnose:stages` after migrating to see what the
  first sweep will reclaim.

---

## [4.2.0] — 2026-10-16

### Changed
- **Every cooldown, timer and alert can be 0, and 0 means off.** The two
  cooldowns and "Interested-unit staleness" now accept 0 (they used to require
  at least 1); the assignment-timer fields already did. With 0:
  - **Not interested / Already listed cooldown:** the unit is not returned to
    the pool automatically.
  - **Staleness:** no interested unit is flagged stale.
  - **Hold timers:** no countdown, and no unit is released from its broker.
  - **"Running out of time":** no warning.
  Off really means off: a unit still carrying a deadline from before the switch
  is left alone too, and a cooldown coming due never pulls back that owner's held
  units whose timer is off. Each value is independent, and raising it again
  resumes the stored deadlines.
- **Anyone can log on a unit.** A broker can now log a call (answered / no
  answer / didn't connect), write notes and add updates on any unit they can see,
  including another broker's or a pooled one. Ownership doesn't change; **Take
  over ownership** is still how a unit moves. Changing the **stage** and the
  listing info stay with the unit's broker or a manager.

### Data
- **Migration 018** sets those eight Settings values to 0 (both cooldowns,
  staleness, the four hold timers and the "running out of time" alert). Only the
  settings row changes; no unit is touched, and every value can be changed back
  from Settings. **Run `npm run migrate` (in `server/`) before starting the
  server.**

---

## [4.1.0] — 2026-10-13

Assignments are back. 4.0.0's "everyone works everything" becomes **"everyone
can see everything; only the owner works it"**. The switch is renamed
`OPEN_VIEW` (in `src/config.ts`, on).

### Changed
- **Ownership is back.** Assign / Reclaim, Reassign, Requests, the Pool tab, the
  assignment timers and the "Expiring soon" chips all return, exactly as in 3.36.
  Only a unit's broker or a manager can work it: log a call, write notes, add an
  update, edit listing info or change the stage. The server enforces this.
- **Everyone can still see every unit.** A broker's Database has a new **All
  units** chip showing the whole vault with an **Assigned to** column. Owner
  details and full numbers show for every unit (no Reveal step).
- A unit that isn't yours opens **read-only**, under **"This unit belongs to X"**
  with a **Take over ownership** button. A pooled unit shows **Request this
  unit**. Once asked, the button reads "Requested — waiting for a manager". Your
  own unit reads "Assigned to you"; a manager sees who holds it.
- **History journal:** stage changes, record opens and number reveals are shown
  to **managers only**. The API leaves them out of a broker's journal. Managers
  see opens as "Opened the record". The 4.0.0 "last activity" hint is replaced by
  the ownership banner.

### Added
- **Take-over requests.** "Take over ownership" sends the manager a request
  tagged **Take-over** (note: "Take over from X"). Its units pop-up has a
  **Currently with** column. Approving it moves the unit, with that owner's other
  units in the same area, from the current broker to the requester, the same way
  a manager's Reassign does. Denying it leaves the unit where it is. Duplicate
  requests, do-not-call units and requests by managers are refused.

### Data
- **Migration 017** adds `requests.kind` (`units` / `takeover`, default `units`).
  Additive: every existing request reads as `units`. **Run `npm run migrate` (in
  `server/`) before starting the new server.** It also applies 016 (stage) if
  4.0.0 never ran there.

---

## [4.0.0] — 2026-10-13

**MAJOR** — changes who can see and work which units, and relaxes number masking.
Controlled by one switch, `OPEN_ACCESS` in `src/config.ts` (on). Setting it to
`false` restores 3.36.0 behaviour, with no data migration.

### Changed
- **No more assignments — every unit is open to everyone.** Brokers now see and
  work the whole Database, including units that were assigned to someone else.
  Nobody requests access any more: the broker **Pool** tab, the manager
  **Requests** tab, the **Assign / Reclaim** bar, the popup's **Reclaim /
  Reassign** bar, the "Request" buttons and the assignment timers ("Expiring
  soon", countdowns, the Assignment timer settings) are all gone.
- A manager marking a unit **Interested** now saves straight away. There is no
  "who works it?" prompt, because there is no one to hand it to.
- The **State** column now reads **Open** for units that were "In pool" or
  "Assigned", and **Interested** for interested units. Display only: the stored
  state is unchanged.
- The broker home page drops the cards built on "my assigned units" (My list,
  Running out of time, pipeline, Due next, Pool snapshot). The calling funnel,
  "You vs the team" and the tips remain. The Database badge now counts your calls
  today.

### Added
- **Stage** for every unit: None, Prospecting, Market appraisal, Listed offline,
  Listed online. It is a new column in the tables (sortable, with a Stage filter
  under Filters) and a one-click switch row at the top of the record popup.
  Every change is written to the unit's history journal as "Stage: A → B".
- **"Read the history first" hint** on the record popup: "Before taking any
  action, make sure you've read this unit's history — someone else may already be
  working on it." It also names the last other person who touched the unit (opened
  it, called, added an update, changed the stage…) and when. It turns amber if
  that was within the last 24 hours.

### Security
- **Owner numbers are shown in full** in every list and record, with no Reveal
  step and so no reveal-lock. This deliberately relaxes the "masked by the server"
  rule (handbook §2) while `OPEN_ACCESS` is on. Opening a record is still written
  to the audit trail, now linked to the unit. The identity watermark is
  unchanged. Exports are unchanged.
- The server refuses assign, reclaim and request actions (`409 assignments_off`)
  while open access is on, so the stored assignments and pending requests stay
  exactly as they were for a later revert.

### Fixed
- The expiry sweep could fail with invalid SQL (`IN ()`) when every expired unit
  had no assigned broker. Such units now return to the pool individually.
- A table column added to the app after you saved your column layout now shows
  up, instead of staying hidden until you find it in Columns.

### Data
- **Migration 016** adds `properties.stage` (ENUM, default `none`) and an index.
  Additive: every existing unit reads as None, and no other column or row
  changes. Like notes, stage is never written by imports or call logging. **Run
  `npm run migrate` (in `server/`) before starting the new server.**
- No assignment data is touched. With open access on, the expiry sweep no longer
  returns held units to the pool; a finished cooldown still does. If you switch
  back, units still held from before carry their old timers, so the first sweep
  will return any long-expired ones to the pool.

---

## [3.36.0] — 2026-10-02

### Added
- **Approve or deny some units of a request.** In Database → Requests, opening a
  broker's requested units now shows a checkbox on every undecided unit and
  **Approve / Deny** at the bottom-right of the pop-up (enabled only once units are
  selected). The rest of the request stays pending for later. A new **Decision**
  column shows each unit as Pending, Granted, Denied or Unavailable, and the pop-up
  says what each decision did (e.g. "2 units granted · 1 no longer available").
  The header checkbox selects only the units currently shown, and the footer warns
  when a filter is hiding selected units.
- The Requests table shows progress on a partly-decided request ("5 of 10
  decided"); its row buttons become **Approve rest / Deny rest** and act only on
  the undecided units. A request closes when its last unit is decided — as
  **partly approved** when only some units were granted. Brokers see the same
  progress in "Your pending requests".

### Changed
- Approving still follows the owner rule: approving one unit also grants that
  owner's other units in the same area, including any in the same request (they
  are marked Granted). A unit that has left the pool, or whose owner is with
  another broker, is marked **Unavailable** — never taken from that broker.
- If two managers decide the same unit at once, the second is refused with a
  clear message and the pop-up refreshes; nothing is decided twice.

### Fixed
- After approving or denying a request, its row no longer loses the per-area
  breakdown in "Requested areas".

### Data
- **Migration 015** adds a nullable `decision` column to `request_units`. Additive
  only: no row changes, and every existing unit reads as undecided — which is what
  a pending request's units are. **Run `npm run migrate` (in `server/`) before
  starting the new server.**

---

## [3.35.0] — 2026-09-17

### Added
- **Export the Report to Excel.** Both the Agents and Area reports now have an
  **Export** button next to Columns. It downloads exactly what's on screen — the
  columns you've chosen, in the order shown, the current sort, and the active date
  range — as an `.xlsx` file (the range is written at the top of the sheet).
- **Total units count at the top of data lists.** The properties and leads tables
  now show the total (e.g. "1,240 properties") at the top next to the Columns
  button, as well as in the footer, so the size of the list is visible without
  scrolling down.

### Changed
- **Managers can reveal a number without logging a call.** On the manager portal,
  revealing an owner's number no longer locks the record — a manager can reveal to
  check a number and then close or move to the next unit without being forced to
  log a result. (Brokers still must log a result after revealing.) The reveal is
  still recorded in the record journal and the audit trail exactly as before.
- **Manager calls no longer count towards the calling metrics.** Calls made by a
  manager are excluded from every performance figure (calls, answered, calls/day,
  answer/interest rates, units called/reached, the funnels and their drill-downs)
  so those numbers reflect the brokers' effort only. Manager calls are still stored
  and still shown in the record journal and audit trail.
- **Report "Calls/day" total is now the average, not the sum.** The Agents report's
  total row shows the average calls/day across the listed brokers (total calls ÷
  working days ÷ number of brokers), instead of adding up each broker's rate.
- **The Database "Filters" menu now scrolls.** When zoomed in, the full list of
  filters no longer runs off the bottom of the screen — the menu caps to the
  window height and scrolls inside, keeping every field (and "Clear all filters")
  reachable.

### Security
- **Ownership expiry now shows in the journal as a system action.** When a unit's
  hold runs out of time and it's auto-returned to the pool, the record journal now
  records **"Auto Reclaimed (Expiry of ownership)"** attributed to **System** — not
  to a manager. Unattributed audit events read as "System" everywhere they appear.

Client + server rebuild — **no migration** (uses the existing audit trail and the
existing user role).

---

## [3.34.0] — 2026-09-16

### Added
- **The Report total bar is now clickable.** Clicking a total figure opens the
  same units pop-up as the per-row numbers, but aggregated across everyone — e.g.
  the Agents "Assigned" total → "Assigned — all agents", the Area "New interested"
  total → "New interested — all areas". Count columns are clickable; the rate
  columns (answer/interest/coverage/calls-per-day) stay plain, since they aren't a
  list of units.

Client rebuild only — no server change, no migration.

---

## [3.33.0] — 2026-09-15

### Changed
- **Report page shows one report at a time, toggled.** Two buttons at the top —
  **Agents report** and **Area report** — switch between the broker and area tables
  instead of stacking both. The visible table is taller (≈75% of the viewport, but
  never so tall that the **Data ROI** summary is pushed off-screen), with its header
  and total bar pinned and the rows scrolling within. The Data ROI summary stays
  visible at the bottom in both views.

Client rebuild only — no server change, no migration.

---

## [3.32.1] — 2026-09-15

### Changed
- **Report tables' max height is now `50vh`** (half the screen) instead of a fixed
  460px, so how many rows show before scrolling scales with the monitor.

Client rebuild only — no server change, no migration.

---

## [3.32.0] — 2026-09-15

### Added
- **Total bar + bounded, scrollable Report tables.** Both the Brokers and Area
  breakdown tables now show a **totals row pinned to the bottom** (sums for the
  count columns; the rates are recomputed from the totals, not averaged), and each
  table has a **maximum height** — the column header stays pinned at the top, the
  total bar at the bottom, and the broker/area rows scroll between them, so a long
  list no longer stretches the whole page.

Internal: `AnalyticsTable` gained optional `showTotals`, `maxHeight`, and a per-column
`total` accessor. Only the Report opts in — the dashboard board and drill-down popup
are unchanged.

Client rebuild only — no server change, no migration.

---

## [3.31.1] — 2026-09-15

### Changed
- **Pop-up list: the Columns button now sits in line with Search + Filters** (on
  the right of the same row), instead of on its own line below. `AnalyticsTable`
  gained an optional `toolbarLeft` slot; the drill-down popup passes its filter bar
  into it. The Filters dropdown still opens correctly.

Client rebuild only — no server change, no migration.

---

## [3.31.0] — 2026-09-15

Report-page refinements — brokers work a 5-day week.

### Changed
- **Calls/day now divides by working days (Mon–Fri), not calendar days.** Brokers
  don't call at weekends, so a full week counts as 5, not 7 — the per-day figure
  is no longer diluted by Saturdays and Sundays. Applies to every multi-day range
  (This week / Last 30 days / Custom); the cell tooltip shows the exact divisor.
- **Date range: "This week" (from Monday) replaces "Last 7 days."** It runs from
  Monday of the current week through now, so the figures line up with the working
  week rather than a rolling 7×24h window.
- **Pop-up filter bar fits on one line.** The drill-down table's Search box is now
  compact (shorter placeholder, fixed width) so Search · State · Filters no longer
  wrap onto a second line.

### Fixed
- Removed a set of React dev-console warnings caused by mixing the `font` shorthand
  with `fontWeight` on the clickable numbers and link-buttons (Report, dashboard
  funnel, audit, dialogs) — replaced the shorthand with explicit `fontFamily` /
  `fontSize`. No visual change.

Client rebuild only — no server change, no migration.

---

## [3.30.1] — 2026-09-15

### Changed
- **Moved the owner + Reveal tab back to the middle column** (it briefly moved to
  the left in 3.30.0), so the left column has more room. The left now carries the
  property facts, the "Information" section, and notes; the middle leads with the
  owner name + masked number + Reveal, then the call outcome. The number still
  shows only once.

Client rebuild only — no server change, no migration.

---

## [3.30.0] — 2026-09-15

Record-popup cleanup — free up space and stop showing the phone twice.

### Added
- **Listing "Information" is written to the record's journal.** Saving the asking
  price, asking rent, or listing notes now leaves a dated "Listing info" entry on
  the timeline (e.g. "Asking price: AED 3,750,000") — only for the fields that
  actually changed, so re-saving with no edits writes nothing.

### Changed
- **Owner + number consolidated into one "reveal tab."** The separate owner box
  is gone; the owner's name and masked number(s) now sit together with a **Reveal**
  button — pressing it swaps in the real numbers (with copy). The number no longer
  appears twice on the page: the call column is now just "Log the outcome."
- **The "Information" section moved to the left**, directly under the owner, instead
  of below the call outcome.
- **"Save information" appears only when something changed** (and shows "Saved ✓"
  once saved), matching how the notes field behaves.

Client + server rebuild — no migration (the journal entry uses the existing audit
trail).

---

## [3.29.0] — 2026-09-15

Polish pass from a full review of the build — all verified in the app.

### Added
- **"Awaiting text" quick filter** on both the broker Database and the manager
  Database, next to "Awaiting callback". One click lists every unit whose last
  outcome is "Text requested" — the worklist for owners you're waiting to hear
  back from over text. Completes the v3.28.0 outcome.

### Changed
- **Requests → "view units" now opens the shared drill-down popup** (search, the
  full Filters button, sortable/show-hide columns, and click a unit to open its
  record) instead of the old plain static table — so it matches every other
  "click a number" list in the app.

### Fixed
- **Missing background tints.** Several status pills and message boxes used an
  invalid `var(--token)NN` colour (you can't append alpha to a CSS variable), so
  their tint silently didn't render — the login/change-password error boxes, the
  Users active/deactivated pill, the import "Detected" banner, and the Requests
  status chips. Switched to `color-mix(...)`; text colours were already correct.
- **Escape closes the record popup and the drill-down popup.** Matches the ← / →
  paging that was already there; Escape on the record still can't skip logging a
  revealed number (same guard as the Close button).

Client rebuild only — no server change, no migration.

---

## [3.28.1] — 2026-09-15

### Fixed
- **The record popup lost the carried-over interest when toggling the connection.**
  On opening a unit, its standing interest (Interested — sell / rent, or Not
  interested) is pre-selected. Clicking **No answer** and then **Answered** again
  used to leave it unselected, because switching away from "Answered" wiped the
  result chips. It no longer clears them — the standing interest survives flipping
  the connection back and forth. A non-answered call still ignores the chips (only
  an answered call records result tags), so nothing about a no-answer save changes.

Client rebuild only — no server change, no migration.

---

## [3.28.0] — 2026-09-15

### Added
- **New call outcome: "Text requested".** For when the owner answers but asks to
  continue over text rather than talk right now. It is **not** an interest
  decision — the unit stays in play (same timer behaviour as "Call back later")
  so it can be **updated later** once the texting yields more. Available on the
  property record's outcome list (manager) and the broker dialer. It offers an
  **optional** "check back on" date (a reminder), unlike "Call back later" which
  requires one. It counts as **reached** on every report and funnel, and is
  **never** counted as interested. Picking it clears any "Interested" / "Not
  interested" selection (and vice-versa) so a single call is never contradictory.

### Data
- Migration **014_text_requested_outcome** adds `textRequested` to the outcome
  ENUMs on `properties.last_outcome`, `leads.last_outcome` and `calls.outcome`.
  Additive only — no existing value or row changes. **Run `npm run migrate` on
  deploy** (this is now the latest migration; the live batch needs 003–014).

Server + client rebuild + `npm run migrate` on deploy.

---

## [3.27.0] — 2026-09-15

### Added
- **Full "Filters" button on the pop-up unit lists.** The drill-down pop-up (the
  table that appears when you click a report/dashboard/board number, or a
  conflict count) now carries the **same filter bar as the main data-table
  pages** — Search + State inline, and one **Filters** button holding Community,
  Sub-community, Bedrooms, Property type, Size & Plot bands, Nationality, Last
  outcome, Assigned to, Tenancy, Last call, Follow-up, Purchase date, Last-sale
  price, Contact info and Has-a-note. Dropdowns only offer the values present in
  the list, and the active-filter count shows on the button.

### Changed
- The table filter primitives (the Filters popover fields and the "called within"
  date logic) now live in one shared module (`components/common/propertyFilters`),
  used by both the main tables and the pop-up lists — so the two can't drift apart.
  No behaviour change to the main tables.

Client rebuild only — no server change and no migration.

---

## [3.26.0] — 2026-09-14

### Added
- **"Information" section on the record popup — asking price / rent + listing
  notes.** When a unit is interested, a new section under the call outcome and
  Save captures the **asking price** (interested to sell), **asking rent**
  (interested to lease) and free-text **listing notes**. It's kept on the unit's
  record (shown whenever the unit has listing info), saved on its own — and
  preserved through call-logging, assignment and re-imports.

### Data
- Migration **013_listing_info** adds nullable `asking_price`, `asking_rent`,
  `listing_note` columns to `properties`. Additive; never written by import, so
  existing data and re-imports are unaffected. **Run `npm run migrate` on deploy.**

Server + client rebuild + `npm run migrate` on deploy.

---

## [3.25.0] — 2026-09-14

### Changed
- **Record popup: the call form starts fresh, but the interest status carries
  over.** Opening a record no longer pre-fills "Answered / No answer" from the
  last call (that made it look like a call was already staged). Those buttons now
  start blank, ready for a new call. Only the standing **interest** (interested
  for sale / rent / not interested) stays selected from the previous outcome. The
  last outcome is still shown — now as a small chip in the record header — instead
  of the old "Current status" banner.

No schema change / no migration — pull + rebuild (client) + restart.

---

## [3.24.0] — 2026-09-14

### Added
- **Deactivating a broker who still holds units now asks what to do with them.**
  Instead of a plain confirm, a prompt offers: **Reclaim all to pool**, **Reassign
  all to another agent**, or **Deactivate & keep the units on them** — plus **View
  units** (the quick list, each row opens the full record). Units are never
  silently stranded on a deactivated broker.
- **Quick units popups now have table controls** — click headers to sort, choose
  which columns show (remembered), and a quick filter (search + State + Community).
  Applies to every drill-down list, the reassign-conflict list, and the deactivate
  view.

### Changed
- **Deactivated brokers drop out of the agent filter and reports once they hold no
  units.** A broker who is deactivated but still holds units keeps showing (so
  their units stay attributed and reachable); once their units are reclaimed or
  reassigned, their name no longer clutters the agent filter or the reports.
  (Assign-target pickers still list active brokers only.)

No schema change / no migration — pull + rebuild (server + client) + restart.

---

## [3.23.0] — 2026-09-11

### Added
- **Reassigning warns you before disrupting a live deal.** When assigning units to
  a broker would touch an owner already being worked in **another broker's
  portfolio** (an interested unit), a prompt appears first: it names how many
  owners/units conflict, and you choose **Reassign all** or **Skip those owners**
  (leave them with the broker working them). The conflicting count is clickable →
  a table of those units → each opens the full record; closing a layer returns to
  the one beneath, so the prompt waits until you decide. Works from the Database's
  Assign button and from the new manager bar in the record popup.
- **Manager actions on the record popup.** When a manager opens a unit, the top of
  the popup now shows manager controls — **Reclaim to pool** and **Reassign to a
  broker** — instead of the broker's dialing-progress bar. Reassigning from here
  runs the same conflict check.

No schema change / no migration — pull + rebuild (server + client) + restart.

---

## [3.22.0] — 2026-09-11

### Added
- **Click any report number to see the units behind it.** The figures on the
  Dashboard and Report are now drill-downs: click a number and a table pops up
  listing exactly those units, scoped to the same broker, period and area the
  number came from.
  - **Dashboard funnel** (manager and each broker's own): click Assigned, Called,
    Reached or Interested to see those owners/units for the selected period.
  - **Daily broker board** and **Report broker table**: click a broker's Assigned,
    Total attempts, No answer, Answered, New interested, Owners reached or
    Follow-ups due.
  - **Report area table**: click an area's Units, Callable, Assigned, In pool,
    Untouched or New interested.
  - Each unit row opens the full record (history, notes, Add update).
  - Columns that count *calls* (attempts / answered / no answer) show the distinct
    units with a header like "6 units · 8 no-answer calls", since one owner can be
    called more than once. Rate columns aren't clickable.
- The Requests page no longer shows a "View units" label — the area summary itself
  is the click target, matching the new drill-downs.

No schema change / no migration — pull + rebuild (server + client) + restart.

---

## [3.21.0] — 2026-09-11

### Changed
- **The Buyer Leads section is hidden for now — Prospector is a property-owner
  calling tool.** Removed the leads entry points from the UI: the Database "Buyer
  leads" tab, the broker's Owners/Buyer-leads switch, the import wizard's Leads
  module, and the home "buyer leads" tile. One flag (`src/config.ts`
  `LEADS_ENABLED`) gates all of it — the leads code and any imported lead data are
  untouched, so flipping it back to `true` restores the section with no other
  change. (All reporting is owner-only regardless, so numbers are unaffected.)

No schema change / no migration — pull + rebuild (client) + restart.

---

## [3.20.1] — 2026-09-10

### Fixed
- **Coverage % now credits only the calls the current holder actually made.** It
  read the unit's "last called" timestamp, which survives reassignment — so a
  broker who inherited a unit already showed it as "worked". It now checks for a
  call logged by the current holder.

### Changed
- **Clearer filter labels** so a unit's *current status* can't be mistaken for the
  Report's date-range figures: the Database/Today chips now read "Interested
  (now)", "No answer (last call)" and "Awaiting callback".

### Removed
- Tidied dead reporting code left over from the interested-counting rework — the
  old call-based "interested" totals are gone from the codebase, so "interested"
  can only ever mean distinct units.

No schema change / no migration — pull + rebuild (server + client) + restart.

---

## [3.20.0] — 2026-09-10

### Changed
- **The prospecting funnels are now measured in owners/units end-to-end, so they
  always narrow and read true.** Previously the funnel mixed *call counts*
  (Called, Reached) with *property counts* (Interested), so it could widen — e.g.
  "Called" (every attempt) showing bigger than "Assigned" (units) — and the
  interest rate divided properties by calls. Now every stage is **distinct
  owner-property units**: Assigned → Units called → Units reached → Interested,
  on both the manager and broker home. Only owner-property calls count (buyer-lead
  calls never leak in). The "no answer" tile is now "not reached" (owners called
  but not connected).
- **"Interested rate" now compares like with like — interested owners ÷ owners
  reached** (both distinct units), on the Report broker table, the daily board,
  the Data-ROI panel and the manager momentum card. A new optional **Owners
  reached** column exposes the denominator. Answer rate is unchanged (reached ÷
  calls, both call events) — it measures call quality, which is a call metric.

No schema change / no migration — pull + rebuild (server + client) + restart.

---

## [3.19.1] — 2026-09-10

### Changed
- **The "Add update" button on the history journal now reads clearly as a
  button** — a gold-outlined, tinted control instead of the faint ghost style, so
  it's obvious you can add a journal update without logging a call.

No schema change / no migration — pull + rebuild (client) + restart.

---

## [3.19.0] — 2026-09-10

### Added
- **"Add update" — note progress on a record without logging a call.** The record
  popup's history journal now has an **Add update** button: type an update (an
  email sent, a viewing booked, any progress) and it's added to the journal,
  dated and attributed, with no call logged and no effect on call counts or the
  last outcome. Like saving notes, adding an update counts as working the unit and
  renews its assignment hold.

### Changed
- **A record now shows its current outcome when you reopen it.** The outcome tabs
  used to reset to blank every time; they now open pre-selected to the unit's last
  recorded outcome, with a **Current status** line (the outcome, who set it, when)
  — so anyone opening the record, including a newly-assigned agent, sees where it
  stands. The pre-filled status is a preview only: it can't be saved as a fresh
  call until you actually pick/confirm an outcome, so reopening never logs a
  duplicate.

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.18.0] — 2026-09-10

### Changed
- **"Interested" now means the same thing everywhere — a distinct interested
  PROPERTY, never an interested call.** After the Report tables (v3.17.1–3), the
  remaining places that still counted interested *call events* now count distinct
  units that became interested (a transition into interested, counted once each):
  the **prospecting funnel** (manager + broker, every period), the manager
  **daily board's** interested-today column, the **momentum** card, the broker
  home's **interested (all-time)** and today figures, and the **Data-ROI** panel
  — so "cost per interested" is now cost per interested *unit*. Logging two
  interested calls on the same property no longer shows "2 interested" anywhere.
  (The Database's Interested filter is a live snapshot of units interested right
  now, unchanged by design.)

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.17.3] — 2026-09-10

### Changed
- **Report → Area breakdown: "Interested" is now "New interested", and follows
  the date range.** The area table's interested figure was a lifetime snapshot of
  units whose last outcome is currently interested; it now counts the **distinct
  units in each area that newly *became* interested in the selected period**,
  using the same transition rule as the broker table (a fresh interest counts, a
  follow-up that stays interested does not, a re-interest after any non-interested
  outcome counts, and sell + rent on one unit counts once). So the two tables now
  answer the same question — "how much new interest was generated" — for brokers
  and for areas over the same window. The Database's Interested filter is
  unchanged (it stays a live snapshot of units interested right now).

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.17.2] — 2026-09-10

### Changed
- **Report "Interested" is now "New interested" — units that newly *became*
  interested in the selected period.** A unit counts when a call in the range
  moves it into interested from a non-interested state; a follow-up that merely
  keeps an already-interested unit interested does **not** count; a unit that
  swings interested → not-interested → interested again **does** count as a fresh
  interest; and logging both "interested to sell" and "interested to rent" on one
  unit still counts it **once**. Any non-interested prior outcome (no-answer,
  callback, not-interested) breaks the streak. Attributed to the broker who made
  the transitioning call. Refines v3.17.1 (which counted any interested call in
  the range).

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.17.1] — 2026-09-10

### Fixed
- **The Report's "Interested" now counts interested UNITS, not interested calls.**
  It was counting every interested *call* a broker logged, so re-calling the same
  unit (or a unit whose outcome later changed) inflated the number and it didn't
  match the Database's Interested filter. It now counts the **distinct units** a
  broker got an interested outcome on, scoped to the selected date range. The
  dashboard's daily broker board uses the same corrected count. (The prospecting
  funnel stays a call-conversion measure by design.)

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.17.0] — 2026-09-10

### Added
- **Filter by units WITHOUT contact info.** The data tables' "Callable only"
  checkbox is now a **Contact info** dropdown — Any / Has a number / No number —
  so you can filter to units that have no contact number as easily as those that
  do. Applies to every data table (manager Database, broker Database/Pool).
- Server: `/api/properties` gained a `noContactOnly` filter (the inverse of
  `callableOnly`).

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.16.1] — 2026-09-10

### Fixed
- **A call can no longer be logged as both "Interested" and "Not interested".**
  On the record popup's outcome chips, "Interested — sell/rent" and "Not
  interested" (incl. "Living in property") are contradictory, so picking one now
  clears the other — they can never both be selected or saved.

Client-only. No schema change / no migration.

---

## [3.16.0] — 2026-09-10

### Added
- **The manager Requests table now shows a per-area breakdown of each request**
  — Community · Sub-community with a unit count for each, plus the total —
  instead of a vague "N communities" label when a broker hand-picks units across
  several areas.
- **Click a request's area summary to open a popup** listing the individual
  requested units (unit, community, sub-community, beds, size, state, owner).
- Server: each request from `GET /api/requests` now carries an `areas` breakdown
  computed from its hand-picked units, and a new `GET /api/requests/:id/units`
  returns those units (manager-only, masked).

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.15.1] — 2026-09-09

### Fixed
- **Report page hardened against a client/server version mismatch.** If the
  frontend and backend are ever out of step (e.g. the client bundle wasn't
  rebuilt on deploy), the Report's tables now fall back to empty instead of
  crashing the page. (Version bump also serves as a deploy marker — the login
  screen showing this version confirms the new frontend is actually live.)

Client-only. No schema change / no migration. **Deploying only takes effect
once the CLIENT is rebuilt and the browser loads the new bundle.**

---

## [3.15.0] — 2026-09-09

### Changed
- **Dashboard: "Data coverage" is now "Area coverage"** — it shows, per area
  (community · sub-community), how much of that area's callable stock has been
  called, biggest areas first, instead of per uploaded data set.
- **Dashboard broker board now shows "Areas held" by default** — each broker's
  areas + unit counts, matching the Report. (Still customisable via Columns.)

Client-only. No schema change / no migration.

---

## [3.14.0] — 2026-09-09

### Changed
- **The Brokers table now leads with an "Areas held" column** — each broker's
  areas (community · sub-community) with the unit count in each — matching the new
  Area breakdown table. So you can see which areas a broker works and how many
  units in each, not just which upload sheets they hold. The old "Data assigned"
  (data-set) column is still there, one click away in Columns.
- Server: each broker row on `/api/dashboard/team` now carries its per-area
  holdings alongside its per-data-set holdings.

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.13.0] — 2026-09-09

### Changed
- **The Report's second table is now an "Area breakdown" instead of a data-set
  breakdown.** It lists every area (Community + Sub-community) with the brokers
  holding units there (name + unit count), plus Units, Callable, Assigned, In
  pool, Untouched and Interested per area — so when one uploaded sheet spans
  several areas you can finally see how many of a specific area's units each
  broker holds. Columns are sortable + show/hide/reorderable like every other
  table. (The brokers' "Data assigned" column and the Data-ROI tiles are
  unchanged; per-data-set figures still live on the Control screen.)
- Server: `/api/dashboard/team` now returns per-area stats + a broker×area
  holdings matrix (new `areaBreakdown` / `areaAssignmentMatrix`) in place of the
  per-data-set breakdown.

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.12.0] — 2026-09-09

### Added
- **The manager Database now has the same quick-filter chips as the broker
  Database** — next to Filters: All · ⏰ Expiring soon · Due follow-up · Never
  called · No answer · Call back later · Interested. ("To call" is broker-only —
  a personal working-list; for the manager "All" clears the quick filter.) They
  sit in the sticky filter bar, combine with the State filter and the rest of the
  filter bar, and clear the current multi-selection when switched.

Client-only. No schema change / no migration.

---

## [3.11.0] — 2026-09-09

### Added
- **In the Activity Log, the Unit is now clickable** — click it to open that
  property's full detail popup (the same record view as the Database), so you can
  review a unit without leaving the log. Prev/next steps through the other units
  referenced on the current page. Entries whose unit no longer exists stay plain
  text. Server: each activity row now carries the first still-existing linked
  property id.

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.10.1] — 2026-09-09

### Fixed
- **Brokers were being wrongly throttled ("capped") on a busy day.** The rate
  limiter was meant to count requests per user, but it read the user too early
  (before sign-in is resolved on each request) and always fell back to the
  client IP. Since the whole office shares one office IP, the entire team drained
  a single shared budget (300 requests/min, 60 number-reveals/min) — so on a busy
  morning a broker could be blocked with "Too many requests" even though **there
  is no per-day call limit** (that was removed long ago). Now keyed by the
  signed-in session, so each person gets their own budget as intended. Recent
  dashboard auto-refresh made the shared-bucket contention worse, which is why it
  surfaced now. No limits were lowered; login stays rate-limited per IP.

No schema change / no migration — pull + rebuild (server) + restart.

---

## [3.10.0] — 2026-09-09

### Changed
- **The dashboard's broker board now offers the exact same columns as the Report
  broker table** — Data assigned, Assigned, Total call attempts, No answer,
  Answered, Interested, Answer rate, Interested rate, Last call, plus Team,
  Coverage %, Follow-ups due, Days since last call and Calls/day — all
  show/hide + reorderable and click-to-sort. The board's call columns are scoped
  to **today** (the board stays "today"); assignment/coverage are the current
  book, exactly as on the Report. It refreshes live on the same 30s cadence.
- Under the hood the two tables now share one column definition
  (`brokerColumns.tsx`) so they can never drift apart; the board's saved layout
  key was reset (new columns).

No schema change / no migration — pull + rebuild + restart.

---

## [3.9.0] — 2026-09-09

Made the manager dashboard's broker board sortable + customisable, and the
dashboard live.

### Added
- **The daily broker board is now a full table**: click any column header to
  sort (numeric columns sort highest-first on the first click), and a **Columns**
  button to show/hide and drag-reorder columns — remembered per screen, same as
  the Report and Database tables. **Team** is available as an extra column.
- **The dashboard refreshes itself live** — it re-fetches every 30 seconds while
  the tab is open (and the moment you switch back to it), updating the numbers in
  place with no flicker and no reload. A small **● Live** marker sits by the
  funnel's period selector. Chosen deliberately over WebSockets/streaming: no new
  server infrastructure, nothing to break in the proxy, and 30s is effectively
  live for a calling floor.

### Changed
- The broker board's sort/column behaviour now comes from a **shared
  `AnalyticsTable`** (extracted from the Report), so the board, the Report broker
  table and the Report data-set table all behave identically — and the Report
  tables gained click-to-sort in the process.

No schema change / no migration — pull + rebuild + restart.

---

## [3.8.0] — 2026-09-08

Made the manager Report date-range aware and reworked the broker columns.

### Added
- **Date-range selector on the Report** (Today / Yesterday / Last 7 days /
  Last 30 days / Custom range / All time, default Last 30 days). The broker
  table's **call columns follow the selected range**; assignment & coverage
  columns stay a snapshot of the current book (the app keeps no history of who
  held what on a past date), and the data-set table + Data-ROI are all-time —
  each section is labelled so the timeframe is never ambiguous.
- **Four new broker columns** (show/hide + reorderable, hidden by default):
  **Coverage %** (of a broker's callable held units, how many they've called),
  **Follow-ups due**, **Days since last call**, and **Calls/day** (in range).
- Server: `/api/dashboard/team` accepts `from`/`to`; new per-broker
  `callableCoverageByBroker` and `followUpsDueByBroker` queries.

### Changed
- The broker table's default columns are now **Data assigned, Assigned,
  Total call attempts, No answer, Answered, Interested, Answer rate,
  Interested rate, Last call** (in that order). "Reached" is relabelled
  **Answered**, "Calls" is **Total call attempts**, and **No answer** is now
  attempts − answered so the two reconcile.
- Removed the fixed **Calls 7d / Calls 24h** columns — the range selector
  supersedes them, and mixing timeframes in one row was confusing.

No schema change / no migration — pull + rebuild + restart.

---

## [3.7.0] — 2026-08-27

Widened what the data tables can show and filter on — every field added here was
already stored, just not surfaced.

### Added
- **New filters** (in the Filters popover, all tables, manager and broker):
  - **Property type** — filter to Villa / Apartment / Townhouse… (you could already
    see and sort the Type column, but not filter by it).
  - **Last-sale price (AED)** — a min–max band, so "last sold 2–5M" is one query
    (previously "Purchased between" filtered by date only).
  - **Size (BUA, sqft)** and **Plot size (sqft)** — min–max bands.
  - **Follow-up** — has a follow-up scheduled, or one due now (managers previously
    had no follow-up filter; brokers keep their quick chip).
  - **Has a note** — only units someone's written a note on.
- **New columns** (opt-in via the Columns picker; defaults unchanged):
  - **Nationality** — you could filter by it but not see it in a column.
  - **Attempts** — how many times the owner's been called.
  - **Assigned on** — when the unit went to its current broker.
  - **Added** — when the record entered the vault.
  - **Notes** — shows the note text (truncated, full text on hover); hidden in the
    broker pool teaser like the other owner columns.
- Server: `/api/properties` gained the matching filters and a `property_type`
  facet; the new columns are sortable. No schema or data change.

No migration — deploy is pull + rebuild + restart.

---

## [3.6.1] — 2026-08-26

### Changed
- The prospecting funnel's **second metrics line** (on both the manager and
  broker home) is now **evenly spaced and centred** — equal-width, centred tiles
  that fill the card's width, echoing the funnel's own even columns above them,
  instead of being bunched to the left with empty space on the right.

---

## [3.6.0] — 2026-08-26

Redesigned the broker home to match manager mission control — funnel-led, one
organised screen.

### Added
- **Every broker now has their own prospecting funnel** at the top of their home:
  My list → Called → Reached → Interested, with the drop-off % between stages and
  a **Today / This week / This month** selector for the calling stages. A stat row
  underneath carries the day's supporting numbers (no answer, callable, owners,
  due follow-ups, expiring soon, pool, pending requests, all-time interested).
- Server: the broker dashboard endpoint (`/api/dashboard/broker`) now returns a
  per-broker `funnel` block for today / week / month — the broker-scoped
  counterpart of the manager funnel, so a broker still never sees team numbers.

### Changed
- The broker's metric cards (Running out of time, Your pipeline, You vs the team,
  Due next, Pool snapshot, Coach's corner) are now **uniform height and scroll**
  when their lists are long — the same tidy grid as the manager screen, instead of
  the old ragged, truncated cards. The hero band drops its number strip (those
  figures moved into the funnel row) and keeps just the greeting and shortcuts.

No data or schema change — deploy is pull + rebuild + restart.

---

## [3.5.0] — 2026-08-25

Fixed a manager workflow flaw around "interested" calls.

### Fixed / Added
- **A manager logging an "interested" call now asks who works the owner** instead
  of silently settling it into a portfolio (or, on a pool unit, creating an
  orphaned portfolio with no broker). The dialog:
  - offers a **broker picker** defaulting to the unit's **current holder**;
  - **Assign & save** → assigns that owner's **whole same-area group** to the
    chosen broker (so it's never split), then logs the interested call — the unit
    lands in that broker's portfolio;
  - **Keep in pool** → logs the interest on the record but leaves the unit **in
    the pool, unassigned** (new manager-only `keepInPool` on the call API, which
    records the outcome without applying the disposition).
- **Brokers are unaffected** — their own "interested" call saves straight through
  to their portfolio as before.

### Notes
- No schema change and no migration. Guarded by new server tests (keep-in-pool
  leaves the unit pooled; assign-then-interested lands it in the chosen broker's
  portfolio with the group).

---

## [3.4.3] — 2026-08-25

### Changed
- **Restyled the call-session progress banner** (shown when paging through units in
  the record popup) to match the app: a **rounded floating panel** with a border,
  soft shadow and proper padding, the counts as clean divider-separated stat tiles
  (Made · Answered · No answer · Answer rate) with uppercase micro-labels and the
  champagne progress bar. It now stacks above the popup instead of a hard top bar,
  so it never overlaps the box.

---

## [3.4.2] — 2026-08-25

### Changed
- **Removed the broker app's top bar** that just repeated the current page name.
  The broker now goes straight to the page like the manager app does — the sticky
  page header already carries the title.

---

## [3.4.1] — 2026-08-25

### Changed
- **Polished the data-table headers.** The sticky page header + filter bar now read
  as one clean toolbar panel: **rounded corners**, a full border, **generous side
  padding** (nothing sits flush against the edge any more) and a soft shadow that
  lifts it above the scrolling rows. The manager and broker pages now use the exact
  same header styling.

---

## [3.4.0] — 2026-08-25

Slimmer, sticky, uniform headers on the data-table pages.

### Changed
- **The page header is now sticky too**, above the table's (already sticky) filter
  bar — so the title, view toggle and page actions stay pinned while the list
  scrolls. Both bands stack cleanly (the filter bar offsets below the measured
  header height).
- **Page actions moved up into that header**, and the design is slimmer and the
  same for managers and brokers:
  - **Database** — the *Property owners / Buyer leads / Requests* toggle and the
    manager's *broker picker · Assign · Reclaim* now live in the header (no more
    separate action card). The broker's owners/leads switch matches.
  - **Pool** — the "Tick the units you want…" prompt, the note field and the
    **Request** button are now the sticky header.

---

## [3.3.2] — 2026-08-24

### Changed
- **The middle dashboard cards are now all the same height**, and their content
  **scrolls inside** when there's more to see (e.g. a long alerts or activity
  list) — so the grid stays tidy instead of one card stretching the row.

---

## [3.3.1] — 2026-08-24

### Changed
- **Removed the bars under the funnel numbers.** The prospecting funnel now shows
  just the figures and labels stepping across, with the drop-off % between stages
  — cleaner, and no more clamped mini-bars.

---

## [3.3.0] — 2026-08-24

The manager Dashboard, redesigned around a prospecting funnel.

### Added
- **A prospecting funnel** leads the screen: **Total units → Assigned → Called →
  Reached → Interested**, with the drop-off % between stages. A **period selector**
  (Today / This week / This month) drives the calling stages, and a supporting row
  shows No answer (for the period), Active brokers, Pool, Callable, Owners, Buyer
  leads, Communities and Data sets.
- Server: `/api/dashboard/manager` now returns a `funnel` block with per-period
  (today / 7d / 30d) calls, reached, no-answer and interested counts.

### Changed
- **The whole dashboard is tighter and more balanced.** The scattered stat tiles
  and the separate "database" card are folded into the funnel; the rest — Pipeline,
  Momentum (14-day chart + answer/interest rates), Needs attention, Data coverage,
  Latest activity — sit in one filling grid, with the broker board beneath, so the
  open gaps are gone and it reads as one designed screen.

### Notes
- No schema change and no migration (the funnel is aggregated at read time).

---

## [3.2.1] — 2026-08-24

### Changed
- **The broker's quick-filter chips now sit in the sticky header**, next to the
  Filters button — To call, All, Expiring soon, Due follow-up, Never called, No
  answer, Call back later, Interested. They were a separate row above the table;
  now they stay pinned with the rest of the filters while the list scrolls.
  (Added a generic `headerExtra` slot to the table's sticky header for this.)

---

## [3.2.0] — 2026-08-24

Data tables: a sticky, compact filter header.

### Changed
- **The filter bar now stays pinned** at the top while the rows scroll underneath
  — on every data table, for every user (owners and leads).
- **The owner table's filter bar is far more compact.** Search and State stay
  inline; everything else — Community, Sub-community, Bedrooms, Nationality, Last
  outcome, Assigned-to, Tenancy, Last call, **Purchased (from–to)**, and Callable
  — folds into a single **"Filters" popover** with a count of how many are active,
  so the bar is thin and nothing is forgotten. The Purchased date range is now a
  tidy from–to pair inside that popover instead of two wide inputs on the bar.

### Notes
- Making the **column headers** stick under the filter bar too needs a change to
  how the table scrolls (a bounded-height scroll region) — a possible follow-up.

---

## [3.1.2] — 2026-08-24

Follow-ups from the audit.

### Added
- **Assign now asks to confirm.** Assigning selected units from the Database page
  shows a short confirmation naming the broker and warning that each owner's area
  group moves together — so a manager never silently pulls another broker's owner.

### Removed
- **The vestigial "Use the calling dialer" permission.** The dialer was removed in
  v2.1.0 and nothing reads this permission; it's gone from the model and no longer
  granted to new brokers. Existing brokers' stale copy is ignored on load (no
  migration needed).

### Fixed
- **The Database multi-select now clears when you change a filter**, so an
  Assign / Reclaim can't act on rows you selected under a different filter and can
  no longer see.

---

## [3.1.1] — 2026-08-24

Audit pass — a broken production build fixed, dead code removed.

### Fixed
- **The production build (`CI=true npm run build`) was failing.** Dead imports left
  in `ManagerShell` (8, incl. the now-merged Vault/Assignments screens) and
  `VaultContext` (2) tripped "warnings treated as errors" and stopped the build
  from compiling. Removed them; the build now compiles cleanly.

### Removed
- Two dead component files that nothing imported: `broker/HomeTab.tsx` and
  `broker/OwnerScreen.tsx`.

### Changed
- Two leftover "portfolio" labels the v2.5.0 hide missed: the manager Users list
  no longer shows an "in portfolio" tile, and the "interested owners going stale"
  alert no longer says "in portfolios".

---

## [3.1.0] — 2026-08-24

The manager's **Data Vault** and **Assignments** are now one page: **Database**.

### Changed
- **One "Database" page** replaces the two separate tabs. It opens on the owner
  table with the **full filter bar** — so filtering by **State** shows just the
  pool, or just the assigned units, doing the job the old Pool / Assigned tabs
  did — plus the **Assigned-to** column, **multi-select**, and one action bar with
  **Assign to broker** and **Reclaim to pool**. A top toggle switches between
  **Property owners**, **Buyer leads**, and **Requests** (with its pending badge).
  Everything both pages did now lives in one place; nothing was dropped.
- The Dashboard's shortcuts and alerts point at the merged page.

### Notes
- No schema change and no migration. Assign / reclaim / requests still require the
  "Assign & reclaim" permission (the action bar and Requests toggle are hidden
  without it); the page shows for anyone who could see either old tab.

---

## [3.0.0] — 2026-08-24

**A fundamental rule, enforced through the whole lifecycle: an owner's units in
one area are ONE indivisible group** (director-approved — a MAJOR release). Two
brokers can never work the same owner in the same area, and the group never
fragments. A *different* area of the same owner may still sit with a different
broker — that separation is by design.

### Changed (assignment & timer fundamentals)
- **Reassigning one unit reassigns the whole group.** A manager giving any of an
  owner's same-area units to a broker now moves **every** same-area unit of that
  owner to them — from the pool *and* from any other broker. (Replaces v2.7.0's
  refuse-and-reclaim: the manager's move now just carries the whole group.)
- **Reclaiming one unit reclaims the whole group** back to the pool together.
- **The auto-return timer is now owner-level.** Working *any* unit of the owner
  keeps the **whole same-area group** with the broker; the group only returns to
  the pool once the broker has left the **entire owner** untouched past the
  deadline — and then the whole group returns **together**. A neglected sibling
  no longer peels off on its own.
- **"Do not call" applies to the whole owner (in that area).** Marking one unit
  DNC marks every same-area unit of that owner DNC — held or pooled — so no one
  calls that owner again about any of their properties there.

### Security / Data integrity
- Brokers still cannot poach: a **request** can't be approved for an owner already
  held by another broker (those units are skipped from the grant).

### Notes
- **No schema change and no migration.** All of this is enforced inside the
  existing assignment / call / sweep transactions (locked `FOR UPDATE`). The
  sweep now recycles properties at the group level; leads are unchanged
  (one lead = one person). Guarded by a new server suite (`ownerCohesion.test.ts`)
  run against an isolated scratch DB: reassign-moves-group, reclaim-moves-group,
  owner-wide DNC, and the sweep keeping vs. recycling a group.

---

## [2.7.0] — 2026-08-24

**One owner, one broker — per area — is now enforced, not just intended.**

### Security / Data integrity
- **An owner's units in the same area can no longer be split across two brokers.**
  Assignment always *grouped* an owner's same-area pool units onto one broker, but
  nothing stopped a sibling that later lapsed back to the pool from being handed to
  a **different** broker — leaving two brokers cold-calling the same owner. Now the
  assignment gate refuses it:
  - **Manual assign** rejects with a clear message ("<Owner> is already assigned to
    <Broker> in <area> — reclaim their units first, or assign to <Broker>") if any
    of the owner's same-area units are already held (assigned / portfolio / cooling)
    by another broker.
  - **Request approval** silently **skips** any granted unit whose owner is already
    held by another broker in that area — the requester still gets everything else.
  - A **different area** of the same owner may still go to a different broker — that
    separation is by design (different brokers work different areas).
- Guarded by a new server integration test (an owner's same-area unit is refused to
  a second broker; the holding broker can still take it; a different-area unit of the
  same owner can go to another broker).

### Notes
- No schema change and no migration — a check inside the existing assignment
  transaction (locked `FOR UPDATE`, so concurrent assigns serialise). Pairs with the
  v2.6.0 popup list, which makes an owner's other units visible and requestable.

---

## [2.6.0] — 2026-08-24

See the whole owner — across areas and brokers — from the record popup.

### Added
- **"This owner's other properties" on the record popup.** When you open an
  owner you're working, the popup now lists every *other* unit that owner holds
  — in other areas, with another broker, or loose in the pool — each with its
  **area label** and status:
  - **With <broker>** if a colleague holds it (so you know who to coordinate with),
  - **Not assigned** with a **Request** button if it's in the pool — one click
    sends it to the manager through the normal approval loop (it does not
    self-assign).
  This keeps the deliberate rule that assignment only groups an owner's units in
  the **same area** (so an out-of-area unit stays available to the broker who
  works that area), while making the full picture visible and the loose units
  easy to pull in.

### Notes
- No schema change and no migration. A new read-only endpoint
  (`/owner-holdings`) lists the owner's units (area, state, holder — no phone
  numbers); the Request button reuses the existing hand-picked request flow.
- This does **not** yet hard-prevent a same-area sibling that lapses back to the
  pool from being taken by a *different* broker — it makes it visible and
  re-requestable. A stricter owner guard remains available if wanted.

---

## [2.5.0] — 2026-08-21

"Portfolio" is hidden from the interface — **reversibly**, without touching the
engine or any stored data.

### Changed
- **Portfolio is no longer shown as a separate concept.** After the Portfolio
  page was removed (v2.3.0), the state still surfaced in chips, filters and
  dashboards. Now:
  - units in the portfolio state read as **"Assigned"** everywhere (one change in
    `StateChip`, so it covers every table, popup and timeline);
  - **"Portfolio" is gone from the State filter** dropdown;
  - the broker Home and the manager mission-control dashboards **fold portfolio
    into "Assigned"** (pipeline segments and stat tiles);
  - the **Report**'s Assigned column now counts assigned + portfolio, and its
    Portfolio column is removed;
  - the two Settings timers were renamed from "Portfolio …" to **"Interested-unit
    …"** (they still tune the same, now-hidden, keep-interested behaviour).
  - Interested owners are still found via the Database **Interested** filter.

### Notes
- **The engine is untouched and this is fully reversible.** Interested calls still
  move a unit into the portfolio state internally (it just displays as
  "Assigned"); no schema change, no migration, no data rewrite. Say the word to
  bring the label back, or to retire the state for real.

---

## [2.4.0] — 2026-08-21

Two more filters on the Database list.

### Added
- **"Call back later" quick chip.** One tap to show the units the broker parked
  for a callback (last outcome = call back later) — distinct from "Due follow-up",
  which only fires once the follow-up *date* has arrived.
- **"Called" period filter.** A dropdown beside Tenancy: **Today · Yesterday ·
  This week · Last week · This month · Last month** — to review what's been worked
  in a window. The period's exact bounds are computed from the broker's **local**
  calendar (week starts Monday), so the edges follow their day, not the server's.
  It matches on a unit's most recent call (`last_called_at`).

### Notes
- No schema change and no migration — both are read-time filters over data you
  already have. ("Lease ending" and "Vacant" weren't added as chips — they're
  already in the **Tenancy** dropdown.)

---

## [2.3.0] — 2026-08-21

Call-feedback and the broker's Database list, sharpened.

### Added
- **"Agent" call-feedback option.** On an answered owner call the broker can tick
  **Agent** when they reached an agent rather than the owner. It's recorded on the
  call like any other result but keeps the unit in play (no cooldown), and it
  needs **no call-back date** — the follow-up picker only shows for "Call back
  later" / "Possible future interest".
- **"All" and "To call" views on the Database list.** The broker's list now leads
  with two state views: **To call** (the default — the actionable set: assigned +
  portfolio) and **All** (everything they still hold, *including* cooled-off and
  do-not-call units). Marking a unit "Do not call" / "Not interested" no longer
  makes it vanish for good — it's still there under **All**. The other chips
  (Expiring, Due, Never called, No answer, Interested) work the actionable set.

### Changed
- **The journal and unit history now show every ticked result**, not just the
  single strongest one. If a broker ticked "Interested — sell" *and* "Call back
  later" *and* "Agent", all three show as chips (tinted by the call's outcome),
  with their free-text feedback beneath. Applies everywhere calls are listed —
  the record's History Journal, the property detail dialog, and the manager
  timeline — and reads back over calls you already logged.
- **Removed the broker's Portfolio tab.** Its units are the "Interested" ones,
  reachable from the Database list's **Interested** filter, so the separate page
  was redundant. (No data touched — the portfolio *state* is unchanged; only the
  navigation tab is gone.)

### Notes
- No schema change and no migration. "All" widens the broker's own view to the
  states they already hold; owner scope is unchanged, so a broker still only ever
  sees their own units.

---

## [2.2.0] — 2026-08-18

The **Report** screen now shows who holds what, both ways.

### Added
- **Brokers table — a "Data assigned" column.** Each broker row now lists the
  data sets that broker is currently holding units of, one per line, with the
  unit count beside each (biggest first). A dash when the broker holds nothing.
- **Data sets table — an "Assigned brokers" column.** Each data-set row now lists
  the brokers currently holding units of that set, one per line, with the unit
  count beside each. So you can read it either direction — pick a broker to see
  their data, or pick a data set to see who's on it.

### Notes
- "Currently assigned" means units a broker is actively holding — assigned to
  them or saved in their portfolio. Both lists come from one query, so they
  always agree.
- No schema change and no migration — computed at read time from the units'
  current holdings. Both new columns are show/hide-able like every other column
  (the two Report tables reset to their default column layout once on this
  release so the new columns appear).

---

## [2.1.0] — 2026-08-12

Broker workflow simplified; two UI fixes.

### Removed
- **The flipping "calling session" dialer is gone.** Brokers now work owners
  straight from the **Database** table — click a unit to open the record popup
  (reveal · call · outcome · notes · history) and page through units with ← / →.
  Removed the coverflow calling session, its "Start calling" buttons, and the
  session machinery (`CallSessionView`, `CallSessionContext`, `CallFlow`). The
  shared call types moved to `state/callTypes.ts`. The buyer-lead single-call
  dialog is unchanged.
  - Note: the per-broker "Use the calling dialer" permission is now unused (nothing
    gates on it). Left in place for now — say the word to remove it and its toggle.

### Fixed
- **Account menu** now opens **directly above the profile icon** (it used to appear
  in the top-right corner), and the profile icon is **centred** in the sidebar.

### Changed
- **Broker Pool columns** are now a fixed, focused set: Unit, Beds, BUA, Plot, Type,
  Last transaction, Tenancy, Last call, Outcome, State, Floor. The rest are removed
  from the pool's column picker.

---

## [2.0.0] — 2026-08-12

**A change to the fundamentals: how a unit is identified** (director-approved — a
MAJOR release per our versioning rule). This is the definitive fix for units
duplicating when an area is re-uploaded with the location columns mapped
differently.

### Changed (Identity)
- **A unit's identity is now `community + most-specific tower + unit number`**
  (previously the exact community + sub-community + building + number). The "tower"
  is the building when given, otherwise the sub-community — so the same physical
  unit keys the **same** whether the tower name ("Eden House The Canal Townhouses")
  is mapped into the *building* or the *sub-community* column. Re-uploading an area
  with a different mapping now **matches the existing units instead of duplicating
  them**. Different towers (different building/cluster) and different areas
  (different community) stay distinct.
  - Trade-off (accepted): two *different* buildings in the *same* community must not
    share the exact same name, or they'd be treated as one. Real tower names are
    specific enough.
- **Updates match by recomputed identity, from the actual columns** — so this works
  on units already in the app, with **no migration**. An update loads the target
  set's units and matches them by their tolerant identity, independent of the key
  stored at import time (which may predate this change).

### Notes
- No migration and no data rewrite. Existing keys are left as-is; matching
  recomputes the tolerant identity from the location columns.
- Duplicates already created by the earlier bug are **not** auto-merged — delete
  the affected data set and re-import it once on this build to start clean.
- Guarded by new tests: identity tolerance (building vs sub-community), different
  towers stay distinct, and an end-to-end "update with a different mapping doesn't
  duplicate" (including a legacy stored key).

---

## [1.13.0] — 2026-08-11

### Added
- **Data-set updates now leave a trace in the record's History Journal.** When an
  update changes a unit, a per-unit entry is written to that unit's history —
  headlined by the important case, **an owner change** ("Owner changed: John Smith
  → Jane Doe"), and also flagging a new sale, a rental change, or updated details.
  Previously an update silently changed the record with nothing in the journal, so
  a broker had no way to know (e.g.) that the property had sold and the owner was
  now someone else. These entries also appear in the **Activity Log** under a new
  `update` filter, with the owner + unit resolved.

---

## [1.12.2] — 2026-08-11

### Fixed
- **The persistence gap behind the duplicate-on-update bug.** `saveProperties`
  updated a unit's displayed location columns but **not its `unit_key`** (the
  identity). So a re-map corrected the *displayed* location while leaving the key
  stale — and the next update, computing the corrected key, couldn't match the
  unit and inserted a duplicate. The upsert now updates `unit_key` too, so a
  re-map actually persists the corrected identity and later updates match it.
  Diagnosed from the local data (import → re-map → update produced two rows per
  unit with the same display but different keys). Guarded by a new end-to-end
  regression test (`import → re-map → update` must not duplicate).

> ⚠️ Data already duplicated by this bug isn't auto-repaired — delete the affected
> data set and re-import it once on the fixed build.

---

## [1.12.1] — 2026-08-11

Two serious data-management bugs fixed, and re-map rebuilt on a solid footing.

### Fixed
- **Rental value no longer lands in the sale field.** The column auto-mapper read
  any header containing "transaction value" / "price" as the **sale** figure
  before the (too-narrow) rental check ran — so `Rental Transaction Value`,
  `Rental Price`, `Rent Value` were mapped to sale (or dropped). Rental value
  columns now map to rent, and sale-value columns still map to sale. Guarded by
  new regression tests.
- **Re-mapping columns no longer creates duplicate units.** A unit's identity is
  built from the community/cluster/building columns, so re-mapping those changed
  the key and the old "update" flow inserted a duplicate instead of correcting the
  existing unit.

### Changed (Data)
- **Re-map is now its own operation, distinct from an update-with-a-file.** It
  re-interprets the data set's *own retained source* with the corrected mapping and
  **fixes the existing units in place**, matched by source position (not by the
  now-changed key). It is *authoritative*: corrected values overwrite the old ones,
  **including clearing a value that was wrong** (e.g. a sale figure that was really
  rent). All broker work — call history, notes, portfolio/assignment state, the
  property's identity for linked records — is **preserved**. If the corrected
  mapping would change how rows group into units (or merge two units into one), the
  re-map stops with a clear message instead of guessing. Verified end-to-end.
- No schema change / no migration. (Re-map uses the retained source, so a data set
  imported before file-keeping must be re-imported once to enable in-app re-map.)

---

## [1.12.0] — 2026-08-10

The Audit section becomes a full **Activity Log** — readable, searchable, and
exportable.

### Added
- **Rich activity feed.** The log now resolves unit IDs to **owner name + unit**
  (community · cluster · number), and merges in the **call records** so each call
  shows the **result selected and the note** the broker wrote — retroactively, from
  your existing history. Reveals show which owner's number was seen, **masked**
  (••••1234). Renamed "Audit Trail" → "Activity Log".
- **More filters & sort.** Filter by **person**, by **date range**, and a
  **free-text search** (owner, unit, note), on top of the action chips. Every
  column header (Time / Person / Action) is now **sortable**.
- **Export to Excel** of the currently-filtered log — one readable row per event.
  Phone numbers are **masked in the export**, keeping the "numbers never leave in a
  file" guarantee intact.

### Changed
- Action filter chips: removed the dead `cap-block`, added `export` and `edit`.

### Notes
- No schema change and no migration — the feed is built by enriching existing
  `audit` and `calls` data at read time, so the richer history covers events you
  already have.

Dead-code cleanup from the removed view-cap and global-lock features, plus a bug
fix found along the way. No behaviour change for brokers or managers.

### Fixed
- The manager's Users list and edit dialog never reflected a broker's saved
  **office-network lock** state — the server sent `ipLocked` but the frontend
  dropped it, so the column always showed "—" and the checkbox always opened
  unchecked. (The lock itself worked server-side; only the display was wrong.)

### Changed
- Removed all dead plumbing left over from the removed daily view cap and the old
  global Wi-Fi lock: the `enforceCap`/`used`/`cap`/`viewCapOverride`/`dailyViewCap`
  /`wifiLockEnabled` fields and the per-reveal view-count query. The reveal is
  unchanged in behaviour — single record, audited.
- Deleted two unused source files (`PropertyDetail.tsx`, `AppTable.tsx`) and two
  unused dependencies (`idb`, `web-vitals`). ~500 fewer lines.

### Data
- Migration **012** drops three now-dead columns: `settings.daily_view_cap`,
  `settings.wifi_lock_enabled`, `users.view_cap_override`. No live code read or
  wrote them. Verified on a fresh database end-to-end.

### Deploy
- After 011, migration **012** runs on the next `npm run migrate`. Deploy the new
  code, then migrate, then restart — so the running server never references a
  dropped column.

---

## [1.11.1] — 2026-08-10

The first release under formal version control. The number is shown on the login
screen and matches both `package.json` files and the git tag `v1.11.1`.

### Added
- Version number is now displayed on the login screen and kept in step with the
  repo (`src/version.ts`, both `package.json` files, git tag).
- Foundational documentation: **PROSPECTOR-HANDBOOK.md** (what the system is, how
  it is built, the non-negotiables, the incident log, the release process) and
  this **CHANGELOG.md**.
- Read-only diagnostic `server: npm run diagnose:units` to inspect unit-key
  collisions before any identity migration is ever run again.

### Fixed
- Property popup: the progress bar moved to the top of the page; the "Property X
  of Y" count now shows genuine progress instead of jumping in random mode;
  "Previous" retraces the unit you actually came from; rapid arrow-key paging no
  longer fired a burst of duplicate view-writes (which could error and sign you
  out); rental split onto two lines; one fixed popup size for every property.

### Changed
- The daily view-cap limit was removed for everyone.
- The office-network (IP) lock is now a **per-broker** switch under Users, instead
  of one global setting.

### Data
- **Reverted the unit identity back to tower + number**
  (`u|community|cluster|building|unit`), matching the data already stored, and
  **removed the unusable migration 010**. The earlier "number-only" identity
  wrongly treated the same unit number in different towers as one unit; on the
  live data (blank building field, tower held in community/cluster) that would
  have deleted ~141 distinct units. No data migration was needed for the revert.
  See the handbook's incident log for the full story.

### Deploy
- Run `cd server && npm run migrate` — this applies migration **011** (the
  per-broker IP lock column) only. Then rebuild the front end and restart the API.

---

## Earlier history (before formal versioning)

Prospector was built in milestones from 2026-07-16. Formal version numbers start
at 1.11.1; the journey up to that point is summarised here (and told in full in
the handbook), grouped by phase.

### Phase 4 — Protect, measure, refine (early Aug 2026)
- Manager can edit a data set (details, price, re-map columns) and export it to
  Excel with feedback + history; import source retained for re-download + in-app
  re-map.
- Manager analytics tables; track data cost on every upload.
- Property popup redesigned into a compact 3-column work surface with a
  two-section call-outcome model.
- Per-broker toggle for the calling dialer.
- Office-network lock enforced on **every request**, not just at login.
- "Team" section renamed to "Report".

### Phase 3 — Real data, safely (late Jul 2026)
- Update-import: refresh an existing data set while keeping the team's work (blank
  cells never erase; changes merge).
- Co-owners: keep every owner on a unit and switch between them in the dialer;
  multiple numbers per owner.
- Assignment timers: neglected units return to the pool automatically.
- Natural unit sorting; UTC-correct time comparisons.

### Phase 2 — Full-stack (mid Jul 2026)
- **Backend foundation**: MySQL schema, shared domain layer, auth, import staging.
- Front end moved onto the backend (IndexedDB removed); server-side pagination,
  masking and audit; the reveal-and-audit transaction.
- Flexible uploads: unmapped columns are kept and rendered as dynamic columns.

### Phase 1 — The port & platform (16–17 Jul 2026)
- Ported the Flutter Prospector app to React/TypeScript.
- Data-table platform (filters, columns dialog, sort, pagination, multi-select).
- Guided dialer (coverflow), manager mission-control home, Control section,
  request/assignment loop, soft-delete users, first test suite.
