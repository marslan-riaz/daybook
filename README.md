# Daybook

A local-first daily planner and task manager for macOS. Plan the day, run the week on a board, move unfinished work forward, log hours per task, handle recurring work, and get reminded about follow-ups until someone replies.

Built with Tauri 2, React, TypeScript, Vite, Tailwind CSS v4, Zustand and SQLite. Everything is stored on your Mac: there is no account, no server and no telemetry.

**Status:** usable day to day. Packaging, signing and a broader test pass are still to do (see [Roadmap](#roadmap)).

## Features

**Planning**

- **Dashboard:** yesterday's end-of-day note with what got done and what didn't, today's progress, hours logged against the estimate, the week at a glance, what's up next and which reminders are due.
- **Daily Tasks:** add, edit, duplicate, complete and reopen tasks with a description, notes, start time, estimate, actual time, priority, category and image attachments. Overdue tasks are grouped at the top with "Move to today". Each task has a start/stop timer, and each day has an end-of-day note.
- **Weekly Tasks:** a board with Unscheduled plus Monday to Sunday. Drag tasks between days and reorder them within a day. Unfinished unscheduled tasks carry over to the next week.
- **Calendar:** month, week and day views. Drag to reschedule. Mark leave and public holidays.
- **Completed Tasks:** grouped by the day they were finished, with daily totals and Reopen.

**Recurring work and reminders**

- **Repeating tasks:** every day, every weekday, weekly, on selected days, monthly or every X days. Change one occurrence or the whole series. Copies respect your working days and leave, and the same occurrence is never created twice.
- **Reminders:** Email, Conversation, Meeting and Other, plus types you create. They can happen once or repeat until you mark "Got a reply". You can snooze, reschedule, pause, edit or delete each one.
- **Notifications:** a morning planning reminder (8:30 AM by default) and alerts for due reminders. They are scheduled by the Rust side in local time, so they fire while the window is closed. Daybook keeps running in the menu bar and can launch at login.

**Getting data in and out**

- **Quick Import:** paste a plain-text plan. Numbered lines become tasks, and lines under a `Followups` heading become reminders. Duplicates are detected, and you see a preview before anything is added.

  ```
  1. Write the project report (8)
  2. Prepare the client demo - 3 hours
  3. Review open tickets ()

  Followups
  1. Reply from the design team
  ```

  `(8)` or `- 3 hours` is the estimate in hours; `()` means no estimate.

- **Export to Excel** for any date range, **CSV export**, and **JSON backup and restore**.
- **Search** with ⌘K across tasks and reminders.

**Settings:** light, dark or system theme; 12- or 24-hour time; date format; week starting Monday or Sunday; working days and leave; notification times; default task duration.

## Requirements

- macOS with the Xcode Command Line Tools: `xcode-select --install`
- Node.js 20 or newer
- Rust (stable): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`

## Getting started

```bash
git clone https://github.com/marslan-riaz/daybook.git
cd daybook
npm install

npm run tauri dev    # the desktop app, with hot reload
npm run dev          # the UI only, in a browser at http://localhost:1420
```

The first `npm run tauri dev` compiles the Rust side and takes a few minutes. After that, changes in `src/` appear immediately, and changes in `src-tauri/` restart the app.

`npm run dev` runs the same UI without the desktop shell. Data then lives in the browser's `localStorage` instead of SQLite, and notifications and file dialogs are unavailable. Use it for UI work.

Optional: copy `.env.example` to `.env.development` to change the app name shown in the sidebar.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run tauri dev` | Desktop app in development mode |
| `npm run dev` | Frontend only, in the browser |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit tests (Vitest) |
| `npm run build` | Type-check and build the frontend into `dist/` |
| `npm run tauri build` | Production macOS build |

Rust tests: `cd src-tauri && cargo test`.

## Building the app

```bash
npm run tauri build
```

This produces `src-tauri/target/release/bundle/macos/Daybook.app` and a `.dmg` under `bundle/dmg/`.

For one `.dmg` that runs on both Apple Silicon and Intel Macs:

```bash
rustup target add x86_64-apple-darwin aarch64-apple-darwin   # once
npm run tauri build -- --target universal-apple-darwin
```

Builds are signed ad hoc, not with an Apple Developer ID, so macOS warns the first time you open one:

1. Open the `.dmg` and drag Daybook to Applications.
2. Open it once. macOS will refuse.
3. Go to System Settings → Privacy & Security and click **Open Anyway**.

If macOS says the app "is damaged", run `xattr -dr com.apple.quarantine /Applications/Daybook.app` in Terminal and open it again.

To regenerate the icons from `app-icon.png`, run `npm run tauri icon app-icon.png`.

## Where your data lives

```
~/Library/Application Support/com.daybook.app/
├── daybook.db          SQLite database
├── attachments/        images attached to tasks
├── backups/            automatic copy taken before a restore
└── scheduler.json      notification schedule
```

Nothing leaves your Mac unless you export or back it up yourself.

## Architecture

```
src/
├── domain/        Types and pure business rules (no UI, no storage, no Tauri)
├── data/          Storage. repositories/types.ts is the contract;
│                  sqlite.ts (desktop) and local.ts (browser, tests) implement it
├── platform/      Platform-specific code: notifications, files, attachments
├── stores/        Zustand stores
├── components/    Shared UI (ui/ follows shadcn/ui conventions)
├── features/      One folder per screen
└── hooks/
src-tauri/
├── src/lib.rs        Plugins, migrations, commands, menu bar, hide-on-close
├── src/scheduler.rs  Notification scheduling (local time)
├── src/files.rs      Save/Open dialogs for export, backup and restore
├── migrations/       SQL migrations
└── capabilities/     What the window is allowed to call
```

- `features` and `stores` depend on `domain` and the storage contract, never on Tauri. Only `data/repositories/sqlite.ts` and `platform/` touch Tauri APIs.
- Supporting the web, iOS or Android later means adding another implementation of `data/repositories/types.ts` and `platform/`. The screens stay the same.
- Rows use client-generated UUIDs, ISO timestamps and soft deletes (`deleted_at`), which is what a future sync layer needs.
- **Styling:** every colour and font comes from the tokens in `src/index.css`, with light and dark variants. Dark mode is set with `data-theme="dark"` on `<html>`. The fonts (General Sans and Geist Mono) are bundled in `src/assets/fonts/`, so the app works offline.

### Database migrations

Migrations are SQL files in `src-tauri/migrations/`, registered in `migrations()` in `src-tauri/src/lib.rs`, and applied automatically at startup. To change the schema:

1. Add a new numbered file, for example `0007_something.sql`.
2. Add a matching `Migration { version: 7, ... }` entry in `lib.rs`.
3. Never edit a migration that has already shipped.

## Roadmap

- Code signing and notarisation with a Developer ID
- More tests, including end-to-end tests of the desktop window
- Performance work on large task lists

## Known limitations

- **Notifications fire only while Daybook is running,** either with the window open or from the menu bar. "Launch at startup" covers restarts.
- **In development** (`npm run tauri dev`), notifications appear as coming from Terminal. Build and install the app to see them as Daybook. Don't run the dev app and the installed app at the same time: they share the database, so every notification arrives twice.
- **Banners disappear after a few seconds.** To keep reminders on screen until you dismiss them, go to System Settings → Notifications → Daybook and set the alert style to Persistent.
- **Launch at startup** registers whichever build turned it on. Turn it on from the installed app, not from `tauri dev`.
- Image attachments are not included in JSON backups.
