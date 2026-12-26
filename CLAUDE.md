@AGENTS.md

# personal-notepad

A single-user notepad. Next.js App Router, Neon Postgres via Drizzle, Tailwind,
deployed on Vercel. See README.md for setup.

## The database holds real, irreplaceable data

**There is one database.** `.env.local` points at the same Neon database the
deployed site uses. There is no separate dev or test database. Every note in it
is something the user actually wrote and has no other copy of.

This has already caused one real loss: a `DELETE` was sent to a UUID scraped out
of page HTML with `grep | head -1`, on the assumption it was the scratchpad. It
was the user's pinned note, and it was destroyed.

`npm run backup` writes both tables to `./backups/<stamp>/` — `notes.json` for
a restore, `markdown/` so the writing outlives this app, and `work.csv` so the
hours open in a spreadsheet. Run it before anything structural. `/api/export`
serves the same payload (format 2) to any device.

### Rules for touching data

1. **Never issue a destructive request against a row you did not create in this
   session.** Capture the id at creation time from the API response. Do not
   recover ids by scraping rendered HTML, guessing, or taking the first match
   from a list.

2. **Verify identity before destroying anything.** `SELECT` the row and check
   its content matches what you expect. An id that merely came back from a query
   is not proof you have the right row.

3. **Clean up only your own test rows**, and list what remains afterwards so the
   user can see their data is intact. If ownership of a row is ambiguous, leave
   it — an orphaned empty note costs nothing, a deleted real one is gone.

4. **Deletion is soft by default.** `DELETE /api/notes/:id` sets `deleted_at`.
   Permanent removal requires `?permanent=1` *and* only succeeds on rows that are
   already in the trash. Do not add code paths that bypass this, and do not run
   raw `DELETE FROM notes` against the database.

5. **Prefer read-only verification.** Most behaviour can be checked with
   `SELECT`, an API response body, or a status code. Reach for a destructive
   call only when the deletion path itself is what's under test — and then only
   against a row created moments earlier for that purpose.

6. **Schema changes must be additive.** New columns nullable, new kinds added to
   enums. Never drop or rename a column holding user content; `drizzle-kit push`
   will happily execute a destructive diff.

## Tests

`npm test` is safe to run at any time and **never opens a database connection**.
It covers the date and week arithmetic, the timer's totals, and — importantly —
the SQL that the destructive note paths generate, rendered with Drizzle's
`toSQL()` rather than executed. Removing a guard from `purgeWhere`,
`softDeleteWhere` or `structuralUpdateWhere` fails the suite.

`npm run test:db` is opt-in and does talk to the real Neon database. It touches
`work_sessions` only, destroys only rows it inserted itself and holds the ids
of, and refuses to start if a stopwatch is running. Never point a test at
`notes`; assert on generated SQL instead.

Keep the destructive `where` clauses in `lib/notes.ts` rather than inline in a
route — one expression, one test, no second copy to drift.

## Conventions

- Notes are plain markdown text in `content`. Never migrate to a structured
  document model — portability is the point.
- `scratch` is a singleton (`SINGLETON_KINDS` in `db/schema.ts`), with a partial
  unique index on `kind`, and it lives on its own page at `/scratchpad`. Only its
  `content` is mutable: renaming, pinning, moving or deleting it is rejected,
  because that page would then lazily create a fresh empty row and strand
  the writing behind it. It is excluded from the sidebar list and from `/n/:id`.
- `title` is optional; when null the title derives from the first line with
  words on it, markdown stripped (`plainLine` in `lib/format.ts`).
- The layout sends every listable note *with its full text* to the browser
  (tens of KB). `AppShell` holds them; opening a note is `history.pushState`
  plus a lookup, never a server render — that round trip was the app's main
  lag. `/n/[id]/page.tsx` renders nothing; `NoteView` draws the note. The
  route's own page stays mounted (hidden) while a note is open, because
  remounting the dashboard would rebuild the scratchpad from stale cached text.
  A refresh never overwrites a note's text while it has unsaved keystrokes or
  a newer `updatedAt` than the server sent (`merge` in `AppShell`).
- Editor rendering is Bear-style (`editor/livePreview.ts`): block markers —
  headings, bullets, task boxes, quotes — are always drawn and atomic, never
  revealed by the cursor, so text doesn't jump; Backspace right after one
  deletes it whole (`deleteMarkerBackward`). Inline marks reveal only when
  the cursor touches that element. `markdown()` is created with
  `addKeymap: false` so these keys aren't pre-empted.
- `==highlight==` and `#tags` are parsed by `editor/syntax.ts`; tags have no
  table — they're read out of the text (`lib/tags.ts`).
- Folders (`folders` table, `notes.folder_id`) are for saved notes only and
  nest to any depth. Deleting a folder moves its notes and subfolders up to
  its parent first (`lib/folders.ts`, tested in `notes-guards.test.ts`), and
  both foreign keys are `on delete set null` as a backstop: no folder
  operation may ever delete a note. Moves are refused if they'd put a folder
  inside itself (`canMoveFolder` in `lib/folder-tree.ts`, checked on both ends).
- The journal is a page at `/journal` (`JournalPage`), not a sidebar tree; the
  sidebar holds only notes (plus Pinned, Tags, Trash). It draws from the notes
  already in memory, and an open entry links back to it. It files itself: year → month → one entry
  per day, derived from `journal_date` by `groupJournal` (`lib/journal.ts`).
  Those year and month folders are never stored — don't add rows for them.
  Journal entries never carry a `folder_id`; `fileIntoFolderWhere` refuses it.
- Images live in the `images` table (base64 text) and notes refer to them as
  `![](/api/images/<id>)`, served behind the same sign-in. Uploads are shrunk
  in the browser (`editor/images.ts`) and the server accepts only PNG, JPEG,
  GIF and WebP by their magic bytes (`sniffImageType`) — never SVG. There is
  no delete path for images, on purpose: editing a note must never be able
  to destroy a file. Don't add one without a soft-delete like notes have.
- Backups are format 7 (7 added `notes.goal_id`): `notes.json` includes folders, images, goals, habits
  and habit check-ins,
  images are also written to `images/` as files, and the `markdown/` copies
  mirror the folder tree with image links pointed at those files.
  `/api/export` lists images without their bytes (`imagesIncluded: false`) —
  Vercel caps a response at 4.5 MB.
- The in-app backup (sidebar → Back up) is built entirely in the browser and
  is read-only: it fetches `/api/export`, then each image, lays the files out
  with `buildBackupFiles` (`lib/backup-files.ts`: `Notes/` mirroring folders,
  `Journal/<year>/<month>/`, `Goals/<status>/`, `Trash/`, `images/`,
  `notes.json`) and packs them with the dependency-free zip writer in
  `lib/zip.ts`. Chrome can also write the folder directly via
  `showDirectoryPicker`. The last backup time is per device in localStorage.
- Goals live in their own `goals` table at `/goals`. A goal's body is markdown
  like a note; its milestones are the `- [ ]` lines and progress is read out of
  them (`goalProgress` in `lib/goal-rules.ts`) — there is no milestones table.
  Deleting is soft (`goals.deleted_at`, `softDeleteGoal`/`restoreGoal` in
  `lib/goals.ts`), with Undo on the board; edits never reach a deleted goal
  (`liveGoalWhere`). There is no hard delete. Empty `- [ ]` lines don't count
  as milestones.
  `achieved_at` is stamped the first time a goal is achieved, kept when it's
  archived, cleared if it's reopened.
- A goal's notes (research, findings) are ordinary `saved` notes with
  `notes.goal_id` set, so they get history, conflicts and the Trash for free.
  They're listed on the goal sheet's Notes tab (⋯ → Move to trash, with Undo;
  the sidebar's Trash restores them to the goal), not in the sidebar, and never
  in a folder (`fileIntoFolderWhere` refuses them). `listSidebar` reports
  `goalId` only while the goal is live: delete a goal and its notes fall back
  into the sidebar instead of vanishing with it; restore it and they return.
  Backups file them in `Goals/<status>/<goal> - notes/`.
- A goal's journal (the sheet's Journal tab) is the same kind of row with
  `journal_date` set as well: `kind` stays `saved`, so `notes_one_per_day`
  doesn't apply and a day can have several entries, and they stay out of
  `/journal`. The tab is the same list as Notes, named by day; "New entry"
  creates one dated today and opens it in the editor.
- Deleting a goal needs its name typed (`ConfirmByTyping`), from the sheet
  and from the card menu alike. Keep it that way — it's what the user asked
  for, so a misclick can't delete a goal.
- Look and feel: "paper on a desk" — the sidebar sits on `--desk`, the page is
  a floating `.np-sheet`. All colours are tokens in `globals.css`; accents come
  in light/dark pairs (`--accent-l`/`--accent-d`) selected by `data-accent`,
  and `data-theme` forces light/dark. Both are per device, set by
  `Appearance.tsx` and re-applied before first paint by the inline script in
  `app/layout.tsx`. Display type is Fraunces (`font-display`), UI is Inter.
- Dates that represent a *day* (journal entries) are computed in the browser.
  The server runs in UTC and would misfile anything written late in the evening.
- Client components render dates only after mount, via `ClientDate`, for the
  same reason. The dashboard's timer is the one exception: the browser leaves
  its timezone in the `np_tz` cookie so the server can render the right week
  into the HTML, and the client re-fetches only when the week it computes
  disagrees with the one it was handed. Treat the cookie as a hint that may be
  stale, never as the source of truth.
- Note text is saved only through `saveNoteContent` (lib/notes.ts), never a
  bare `update notes set content`. It does three things in one round trip:
  keeps the text it's about to replace in `note_revisions` when due (a new
  editing session after 10 idle minutes, every 30 minutes of a long one, a
  save that drops 40%+ of the text, or a forced overwrite); writes only onto
  the version the editor says it was based on (`baseVersionWhere`, else 409
  with the current text); and thins that note's history older than 14 days
  (`thinRevisionsWhere`: newest per day to 180 days, then per week). The SQL
  of all three is asserted in `notes-guards.test.ts`.
- The editor never discards a version silently. A 409 asks "Keep mine / Use
  theirs"; a leftover localStorage draft (`{v:2,text,base}`) is only replayed
  automatically if the note is still at `base`, otherwise it asks. Whichever
  side isn't chosen is POSTed to `/api/notes/:id/revisions` first. Restoring
  from History keeps the current text there too. Saves run one at a time.
- Habits (`/habits`, `habits` + `habit_checks`) are a behaviour, a cue and a
  target of 1–7 days a week. A check-in is one row per habit per local day;
  unticking sets `done = false` rather than deleting, so habits have no
  destructive path at all, and habits themselves soft-delete like goals.
  Streaks are in days for daily habits and in weeks-meeting-target otherwise
  (`streakOf` in `lib/habit-rules.ts`), so rest days don't break a 3×/week
  habit. Days come from the browser, like journal dates.
- There is no dashboard. `/` redirects to `/scratchpad`, the landing page.
- The work timer is no longer shown anywhere (it went unused). Its table,
  API routes, components and tests are all still in place and its sessions
  still go into backups; the notes below describe it for when it returns.
- Working hours live in `work_sessions`, one row per block, each carrying the
  browser-local day it counts toward. The week's total is a `SUM` over the seven
  days of whichever week the browser says it is — there is no counter and
  nothing resets on Sunday, so a reset that fails to run can't lose a week.
  Because of that, past weeks are just a different `from`/`to` on the same
  query, which is what the log's back/forward paging is. The bar's total is
  always the current week and is fetched separately, so paging through history
  never changes the number on screen.
- The Neon HTTP driver bills a network round trip per statement, so reads are
  written as one query where they can be: `getWeek` returns the week *and* the
  running session, and the cap's corrective `UPDATE` only runs when the row it
  would fix is already in hand. Adding a convenience `select` to a hot path is
  not free.
- A running stopwatch is a row with a null `ended_at`, and at most one exists at
  a time (`work_sessions_one_running`). Elapsed time is the browser subtracting
  `started_at` from now, never a number held in the page — reloading or opening
  another device shows the same session still running.
- The stopwatch reads the whole *day's* total, not the open session's. Pausing
  leaves the number where it is and Start picks up from there; it returns to
  zero only when the day turns over, because the day it counts for is derived
  each tick rather than reset by anything.
- A session left open past `MAX_SESSION_SECONDS` is closed *at* the cap on the
  next read and flagged `auto_stopped`. Keep `ended_at - started_at` equal to
  `duration_seconds` on every closed row; the sum trusts the integer and the log
  displays the timestamps.
- Totals are shown to the minute, so nothing above `Stopwatch` re-renders once a
  second. `Stopwatch` owns the only per-second interval on the page and renders
  a single `<span>`; keep live seconds out of `WorkTimer` state or the whole
  log panel starts re-rendering sixty times a minute for the same strings.
- Everything the browser and the server both need lives in `lib/work-rules.ts`,
  which imports neither the database nor React. That is what makes the totals
  testable, and it is why `lib/work.ts` is `server-only` but the rules are not.
