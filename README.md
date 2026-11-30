# Daybook

A personal productivity and daily task manager for macOS, built with Tauri 2, React, TypeScript, Vite, Tailwind CSS and SQLite. "Daybook" is a working name; change it in `.env` (`VITE_APP_NAME`) and `src-tauri/tauri.conf.json`.

**Status: Phases 1–5 of 6 are implemented.** Phase 6 (packaging and polish) remains. See [What works now](#what-works-now) and [What remains](#what-remains).

## Requirements

- macOS with Xcode Command Line Tools: `xcode-select --install`
- Node.js 20 or newer
- Rust (stable): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`

## Install and run

```bash
npm install
cp .env.example .env.development   # optional

npm run tauri dev    # the desktop app, with hot reload
npm run dev          # frontend only, in a browser at http://localhost:1420
```

The first `npm run tauri dev` compiles the Rust side and takes a few minutes. After that, edits to anything in `src/` appear immediately (Vite hot module replacement). Edits in `src-tauri/` restart the app.

`npm run dev` runs the same UI in a plain browser without the desktop shell. In that mode data is kept in the browser's `localStorage` instead of SQLite, so it is for UI work only.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run tauri dev` | Desktop app in development mode |
| `npm run dev` | Frontend only, in the browser |
| `npm run build` | Type-check and build the frontend into `dist/` |
| `npm run preview` | Serve the built frontend |
| `npm run typecheck` | TypeScript check only |
| `npm test` | Unit tests (Vitest) |
| `npm run tauri build` | Production macOS build |

## Production build for macOS

```bash
npm run tauri build
```

Output: `src-tauri/target/release/bundle/macos/Daybook.app` and a `.dmg` under `bundle/dmg/`. The build is unsigned; on first launch use right-click → Open. Signing and notarisation are part of Phase 6.

To regenerate the icon set from `app-icon.png`: `npm run tauri icon app-icon.png`.

## Sharing with other Mac users

```bash
rustup target add x86_64-apple-darwin aarch64-apple-darwin   # once
npm run tauri build -- --target universal-apple-darwin
```

Output: `src-tauri/target/universal-apple-darwin/release/bundle/dmg/Daybook_<version>_universal.dmg`, one file for both Apple Silicon and Intel Macs (macOS 10.13 or newer). Each person gets their own empty data.

The build is signed ad-hoc, not with an Apple Developer ID, so macOS warns the first time it is opened. Recipients: open the `.dmg`, drag Daybook to Applications, open it once (macOS will refuse), then go to System Settings → Privacy & Security and click **Open Anyway**. If macOS says the app "is damaged", run `xattr -dr com.apple.quarantine /Applications/Daybook.app` in Terminal and open it again. A Developer ID signature and notarisation remove these steps; they need a paid Apple Developer account.

## Database

SQLite, through `tauri-plugin-sql`. The file is `daybook.db` in the app's data folder:

```
~/Library/Application Support/com.daybook.app/
├── daybook.db
└── attachments/<task id>/<file id>.<ext>
```

Images are copied into `attachments/`; the database stores only their relative path.

### Migrations

Migrations are SQL files in `src-tauri/migrations/`, registered in `src-tauri/src/lib.rs` and applied automatically when the app opens the database. There is no setup step.

To change the schema:

1. Add a new file, for example `src-tauri/migrations/0007_something.sql`.
2. Add a `Migration { version: 7, ... }` entry to `migrations()` in `lib.rs`.
3. Never edit a migration that has already run on a real database.

Current tables: `tasks`, `task_attachments`, `daily_notes`, `reminders`, `reminder_types`, `task_series`, `leaves`, `settings`. Migration 2 added `tasks.week_start` (the week an unscheduled task belongs to) and the `reminders` table. Migration 3 added `task_series` (repeat rules) and `tasks.series_id` / `tasks.occurrence_date`, with a unique index on the pair so an occurrence can never be created twice. Migration 4 added `reminders.snoozed_until`. Migration 5 added `reminder_types` (types you create); migration 6 added `leaves`; `reminders.type` holds a built-in key (`email`, `conversation`, `meeting`, `other`) or the id of a custom type.

The notification schedule is not in the database: it is in `~/Library/Application Support/com.daybook.app/scheduler.json` (planning reminder time and on/off, the reminder alerts for the next week, and which alerts already fired), read by the Rust side at startup. Rows use client-generated UUIDs, ISO timestamps and soft deletes (`deleted_at`), which is what a future sync layer needs.

## Project structure

```
src/
├── domain/        Types and pure business rules (no UI, no storage, no Tauri)
├── data/          Storage. repositories/types.ts is the contract;
│                  sqlite.ts (desktop) and local.ts (browser) implement it
├── platform/      Everything platform-specific (file picking, attachment files)
├── stores/        Zustand stores: tasks, settings, UI state
├── components/    Reusable UI (ui/ follows shadcn/ui conventions)
├── features/      One folder per screen: dashboard, daily, weekly, import,
│                  calendar (and Excel export), reminders, completed, search, settings
└── hooks/
src-tauri/
├── src/lib.rs     Plugins, migrations list, commands, menu bar icon, hide-on-close
├── src/scheduler.rs  Planning and reminder notifications, scheduled in Rust (local time)
├── src/files.rs   Save/Open dialogs for export, backup and restore
├── migrations/    SQL migrations
└── capabilities/  What the window is allowed to call
```

How the layers depend on each other:

- `features` and `stores` use `domain` and the `data` contracts. They never import Tauri.
- Only `data/repositories/sqlite.ts` and `platform/` touch Tauri APIs.
- To target the web, iOS or Android later, add another implementation of `data/repositories/types.ts` and `platform/files.ts`; the screens stay as they are.
- Cloud sync and an API would sit behind the same repository contracts.

### Look and feel

Colours and fonts come only from the tokens in `src/index.css` (the Coral system: warm grey paper, ink primary buttons, coral kept for focus and completed work). Fonts are General Sans and Geist Mono, bundled in `src/assets/fonts/` so the app needs no network. Dark mode is set on `<html data-theme="dark">` by `applyTheme` in `settingsStore`. The Dashboard was redesigned with Hallmark; its records are in `.hallmark/`.

## What works now

Phase 1:

- App shell with the sidebar and all eight sections (five show what is planned and in which phase)
- **Dashboard:** date and greeting, "Where you left off" (yesterday's end-of-day note, what was completed, what was not), progress ring, today's totals, overdue count, hours logged against estimate, this week's completed/planned chart, up next
- **Daily Tasks:** add, edit, delete, duplicate, complete and reopen; description, notes, date, optional start time, estimated and actual time, priority, category; move to the next day; overdue tasks with "Move to today"; filter (all, pending, completed) and sort (start time, priority, date added); day totals and progress bar; start/stop timer (one runs at a time); image attachments with preview; end-of-day note
- **Settings:** light, dark and system theme; name for the greeting; default task duration. All persisted.
- SQLite storage with migrations, validation, and errors shown in the UI

Phase 2:

- **Weekly Tasks:** a board with Unscheduled plus Monday to Sunday. Drag tasks between any columns and up or down to reorder (dnd-kit; the order is saved in `sort_order`). Previous/next week, per-column count and hours, week totals, "Add task" per column, click a task to edit it in the side panel. In the current week, unfinished Unscheduled tasks from earlier weeks carry forward and are labelled with their original week. Clearing a task's date in the editor moves it to Unscheduled.
- **Weekly reminders:** "Add weekly reminder" (type Email, Conversation, Meeting or Other; once, every day, or every X days; optionally until replied) and a "Reminders this week" list under Unscheduled with Mark as sent (schedules the next follow-up), Got a reply (stops it) and Delete. Overdue reminders show in the current week. The Dashboard's "Add reminder" button opens the same dialog.
- **Quick Import:** paste text; numbered lines become Unscheduled tasks for this or next week, lines under "Followups" become reminders (every day until replied). `(8)`, `(1.5)`, `(30 min)` and `- 24 hours` set the estimate; `()` means none. A preview lets you untick lines and change priority (default Medium). Duplicates are checked against open tasks, tasks already in that week, open reminders and earlier lines in the paste, ignoring case, punctuation and spacing; each is flagged with its reason, left unticked, and can be ticked to add anyway.

Phase 3:

- **Recurring tasks:** a Repeat option when adding a task (every day, every weekday, every week, selected days, every month, every X days). Occurrences are created as normal tasks from today onward when a day or week is viewed; past days are never back-filled. Each occurrence remembers its date, so moving or deleting one never makes it come back, and the database refuses duplicates. Moving a copy (Move to today, Move to next day, dragging, changing its date) onto a day that already has a copy of the same task merges them instead of showing it twice: a copy nobody worked on (no time, never edited, no images) gives way to the other; if both hold work, both stay. Missed copies do not pile up in Overdue either: untouched missed copies are hidden when the task has a copy today or later (otherwise only the latest shows); a missed copy with time, edits or images still shows.
- **Editing repeating tasks:** saving a change to a shared field (title, description, notes, start time, estimate, priority, category) asks "This task only" or "This and following"; the second also updates the series and later pending occurrences (completed ones are left as history). In the side panel: Make it repeat, Change (from this occurrence on; earlier ones keep the old schedule), Stop repeating. Delete offers "Delete this one" or "This and following". Repeating tasks show a ↻ icon on Daily Tasks and the weekly board.
- **Planning reminder:** a native notification every day at 8:30 AM (time and on/off in Settings), saying how many tasks are planned and overdue. It is scheduled in Rust with the Mac's local time, so it fires while the window is closed; if the Mac was asleep it fires once within 3 hours after. Clicking it opens Daily Tasks on today. Settings has "Send a test notification".
- **Menu bar:** closing the window hides it; Daybook keeps running with a menu bar icon (Open Daybook, Today's tasks, Quit Daybook). Clicking the Dock icon brings the window back. ⌘Q quits.
- **Launch at startup:** a Settings toggle (macOS login item). When started at login, Daybook stays in the menu bar without opening the window.
- When the date changes while the app is running, Daily Tasks moves to the new day and today's repeating tasks are created.

Phase 4:

- **Reminders screen:** sections Due now, Snoozed, Upcoming, Paused and Finished, with a type filter. Add, edit and delete.
- **Reminder types:** Email, Conversation, Meeting and Other are built in. Create your own with "New type" in the reminder dialog, or in Settings → Reminder types, where you can also rename and delete them (reminders of a deleted type become Other). Names must be unique, ignoring case. Only Email reminders say "Mark as sent"; every other type says "Mark as done".
- **Frequencies:** once, every day, every weekday, every week, every X days, each optionally "until replied".
- **Actions on each reminder:** Mark as sent (Mark as done for non-email types) moves a repeating reminder to its next follow-up and finishes a one-off; Got a reply stops it; Snooze (1 hour, 3 hours, tomorrow 9 AM, next Monday 9 AM); Reschedule (new date and optional time); Pause and Resume; Reactivate a finished one.
- **Due notifications:** each reminder alerts on its due date at its time, or at the planning reminder time when it has none. A snoozed reminder alerts again when the snooze ends. A repeating follow-up that is overdue alerts again every day until it is marked as sent or replied. Alerts are fired by the Rust scheduler (local time, missed alerts still fire within 12 hours, each alert fires once, more than three at once are grouped). Clicking a reminder notification opens Reminders and highlights it.
- The sidebar shows how many reminders are due; the Dashboard's "Upcoming reminders" card lists what is due and next, with the same actions. The weekly "Reminders this week" list has the same actions too.

Phase 5:

- **Calendar:** month, week and day views of tasks and reminders (priority dot, start time, ↻ for repeating tasks, estimated hours per day). Drag a task or reminder to another day to reschedule it. Click a task to edit it in the side panel, a reminder to open it on Reminders, a day number to open that day.
- **Export to Excel** (on the Calendar): This week, Last week, This month, Last month or custom From/To dates; include pending and/or completed tasks, description, notes, and a second sheet of reminders. One row per task (date, task, status, priority, category, start time, estimated and actual hours) with a total row. Saved as `.xlsx` through the macOS Save dialog.
- **Search:** the Search box at the top of the sidebar, or ⌘K, searches task titles, descriptions, notes and categories and reminder titles, notes and types. Filter by tasks/reminders, open/done and priority. Enter or a click opens the result on its day (or Reminders).
- **Completed Tasks:** grouped by the day they were completed, with daily totals, last 7/30/90 days or this month, a text filter, Reopen, and the side panel.
- **Settings:** 12- or 24-hour time; date format (11 Nov 2026, Nov 11 2026 or 2026-11-11); week starts Monday or Sunday (unscheduled tasks stay in their week when this changes); reminder alerts on/off and the default time for reminders without one; plus everything from earlier phases.
- **Backup and export** (Settings): "Back up (JSON)" saves every task, reminder, note, type, repeating series and setting in one file. "Restore from backup…" checks the file, shows what it contains, saves a copy of the current data to `~/Library/Application Support/com.daybook.app/backups/`, then replaces everything. "Export tasks (CSV)" writes all tasks as CSV (UTF-8, opens in Excel). Image files are not part of the backup.

After Phase 5:

- **Working days and leave** (Settings → Working days and leave; also "Add leave" on the Calendar): working days default to Monday–Friday. Add leave as a date range with a type (Annual leave, Sick leave, Public holiday, Other) and a note; edit or delete it later. With "Pause notifications on days off and leave" on (the default), the planning reminder does not fire on days off, and a reminder due on a day off (or a snooze ending on one) alerts on the next working day at the default reminder time instead. Leave and days off are marked on the Calendar, the weekly board, Daily Tasks and the Dashboard. Leaves are included in backups.
- **Repeating tasks follow working days and leave:** every-day and every-weekday tasks skip days off and leave; weekly and selected-day tasks skip leave (a weekend day picked on purpose is kept); monthly and every-X-days tasks that land on a day off move to the next working day. When working days or leave change, future copies nobody has touched (pending, no time, never edited, no images) are removed and placed again; anything you edited, timed, moved or completed stays. This removal is the app's one hard delete (`discardGenerated`), limited by the database query to such untouched rows.

### How this was checked

- `npm run typecheck`, `npm run build` and `npm test` (105 tests) pass; `cargo test` (7 scheduler tests) passes. The export test checks that a real `.xlsx` file is produced; the backup test round-trips every kind of record, deleted ones included.
- `npm run tauri dev` compiles and runs on macOS; migrations 1–6 apply; the planning reminder fired from the Rust scheduler and was recorded in `scheduler.json`; the desktop window pushes reminder alerts to the scheduler.
- Phase 5 was exercised in headless Chrome (browser mode): month/week views, dragging a task to another day, Export to Excel with presets, ⌘K search opening a result, Completed Tasks with Reopen, 24-hour/US date/Sunday settings surviving a reload, backup and CSV export.
- Restore's SQL was checked against the real schema: every column it writes exists and every column is written.
- Phase 4 was exercised in headless Chrome (browser mode): adding reminders, the sidebar count, snooze, reschedule, pause, edit, mark as sent, got a reply, the type filter, and the Dashboard card.
- Phase 3 was exercised in headless Chrome (browser mode): adding a weekday task, its occurrences on the following days and not on Saturday, "This and following" edits, the weekly board, deleting "This and following", "Make it repeat" with every 2 days, and the Settings section.
- Phase 2 was exercised in headless Chrome (browser mode): importing the example plan, the duplicate warning on a repeated line and on re-importing, dragging tasks to a day, reordering, persistence after reload, dragging back to Unscheduled, Mark as sent, Got a reply, the side panel and the reminder dialog.
- Not yet clicked through by hand in the desktop window: the SQLite read/write path from the UI, desktop attachments, whether notification banners appear and open the right screen when clicked, the Save and Open dialogs for export, backup and restore, the menu bar icon, and launch at startup. The SQL itself was checked against a scratch database.

## What remains

| Phase | Scope |
| --- | --- |
| 6 | Tests, performance, signing and packaging, documentation |

Phase 6 remains: more tests, performance, signing and macOS packaging, documentation. Week start is fixed to Monday until Settings makes it configurable (Phase 5).

## Known technical limits

- **Notifications only fire while Daybook is running** (window open or in the menu bar). After ⌘Q or "Quit Daybook" nothing fires until it is opened again; "Launch at startup" covers restarts.
- **Notifications in development:** under `npm run tauri dev` the notification plugin sends every notification as **Terminal**, so they only appear if Terminal may notify, and they look like Terminal's. To see them as Daybook, build and run the app: `npm run tauri build`, then copy `src-tauri/target/release/bundle/macos/Daybook.app` to `/Applications` and open it. Do not run the dev app and the installed app at the same time; they share the database and would both send every notification.
- **Notification style:** banners in the top-right disappear after a few seconds. To keep reminders on screen until dismissed, set System Settings → Notifications → Daybook → alert style to Persistent (called "Alerts" on older macOS). If nothing appears, check that Daybook is allowed there and that Focus / Do Not Disturb is off.
- **Signing:** builds are signed ad-hoc (`bundle.macOS.signingIdentity: "-"` in `tauri.conf.json`), enough to run on this Mac with working notifications. A Developer ID signature and notarisation, needed to share the app, are part of Phase 6.
- **Launch at startup** registers whichever binary turned it on. Turn it on from the built app, not from `tauri dev`, or the login item will point at the development build.
- Clicking a reminder notification opens Reminders and highlights it while Daybook is running. A notification clicked after Daybook was restarted opens the Reminders screen without the highlight. A group notification ("4 reminders due") opens Reminders.
