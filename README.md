# Nudge

A local-first daily planner and task manager for macOS. Plan the day, run the week on a board, move unfinished work forward, log hours per task, handle recurring work, and get reminded about follow-ups until someone replies.

Built with Tauri 2, React, TypeScript, Vite, Tailwind CSS v4, Zustand and SQLite. Everything is stored on your Mac: there is no account, no server and no telemetry.

**Status:** usable day to day. Packaging, signing and a broader test pass are still to do (see [Roadmap](#roadmap)).

## Features

**Workspaces:** Office, Personal and Agents keep separate tracks. Each has its own tasks, reminders, notes, working days and leave. Switch from the top of the sidebar or with ⌘1 / ⌘2 / ⌘3. Reminders from every space notify you whichever one is open; theme, name and date/time formats are shared. To move one task to another space, open it and use the move buttons at the top of its details; to move several, tick the circles on the left of their rows in Daily Tasks and choose **Move to …** in the bar that appears. In Daily Tasks the circle on the left selects a task and the check button on the right marks it done. A moved task keeps its notes, time, images and source (a repeating task moves that one occurrence, as a one-off).

**Planning**

- **All spaces:** Office, Personal and Agents on one page: today's totals, a card per space (progress, overdue, due reminders, hours, where you left off, running timer, up next, the week) and one "Needs attention" list across spaces. Open a space or a task from there.
- **Dashboard:** yesterday's end-of-day note with what got done and what didn't, today's progress, hours logged against the estimate, the week at a glance, what's up next and which reminders are due.
- **Daily Tasks:** add, edit, duplicate, complete and reopen tasks with a description, notes, start time, estimate, actual time, priority, category and image attachments. Click a task to open its details in a pop-up. Overdue tasks are grouped at the top with "Move to today". Each task has a start/stop timer, and each day has an end-of-day note.
- **Weekly Tasks:** a board with Unscheduled plus Monday to Sunday. Drag tasks between days and reorder them within a day. Unfinished unscheduled tasks carry over to the next week.
- **Calendar:** month, week and day views. Drag to reschedule. Mark leave and public holidays.
- **Completed Tasks:** grouped by the day they were finished, with daily totals and Reopen.

**Recurring work and reminders**

- **Repeating tasks:** every day, every weekday, weekly, on selected days, monthly or every X days. Change one occurrence or the whole series. Copies respect your working days and leave, and the same occurrence is never created twice.
- **Reminders:** Email, Conversation, Meeting and Other, plus types you create. They can happen once or repeat until you mark "Got a reply". You can snooze, reschedule, pause, edit or delete each one.
- **Notifications:** a morning planning reminder (8:30 AM by default) and alerts for due reminders. They are scheduled by the Rust side in local time, so they fire while the window is closed. Nudge keeps running in the menu bar and can launch at login.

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
| `npm run test:cloud` | Hosted storage and access rules against a throwaway local Postgres and PostgREST |
| `npm run test:hosted` | The hosted build in Chrome with synthetic accounts, desktop and phone widths |
| `npm run build` | Type-check and build the frontend into `dist/` |
| `npm run tauri build` | Production macOS build |

Rust tests: `cd src-tauri && cargo test`.

## Building the app

```bash
npm run tauri build
```

This produces `src-tauri/target/release/bundle/macos/Nudge.app` and a `.dmg` under `bundle/dmg/`.

For one `.dmg` that runs on both Apple Silicon and Intel Macs:

```bash
rustup target add x86_64-apple-darwin aarch64-apple-darwin   # once
npm run tauri build -- --target universal-apple-darwin
```

Builds are signed ad hoc, not with an Apple Developer ID, so macOS warns the first time you open one:

1. Open the `.dmg` and drag Nudge to Applications.
2. Open it once. macOS will refuse.
3. Go to System Settings → Privacy & Security and click **Open Anyway**.

If macOS says the app "is damaged", run `xattr -dr com.apple.quarantine /Applications/Nudge.app` in Terminal and open it again.

To regenerate the icons from `app-icon.svg`, run `npm run tauri icon app-icon.svg`.

## Local task bridge

A local assistant (or any script on the same Mac) can create tasks and read their status through a file inbox. There is no network port, and the client never opens the database: it drops a JSON request into a folder and Nudge answers while it is running, even with the window closed to the menu bar. You still mark tasks done in the app.

Every request names a workspace, `personal`, `office` or `agents`, and only that workspace is used, whichever one is open on screen. The CLI defaults to `--workspace personal`. Every create also names the agent (`--agent`); the task shows it as its source, for example **Agent: Claude**, while tasks typed in the app show **Manual**.

### Personal (the default)

Create a task:

```bash
node scripts/daybook-bridge.mjs create --agent Claude --title "Buy groceries" --date 2026-12-17 \
  --request-id 3f2c8a10-5b7e-4c1d-9a2f-6e8b0c4d7a19
```

```json
{ "version": 1, "id": "3f2c8a10-…", "ok": true, "result": { "taskId": "<task id>", "replayed": false } }
```

Read its status, with the `taskId` from that response:

```bash
node scripts/daybook-bridge.mjs status --task-id <task id>
```

```json
{ "version": 1, "id": "…", "ok": true, "result": { "taskId": "<task id>", "status": "pending", "completedAt": null } }
```

### Office

```bash
node scripts/daybook-bridge.mjs create --workspace office --agent ChatGPT --title "Prepare the client demo" \
  --date 2026-12-17 --start 09:30 --estimate-minutes 45 --request-id 7b1d9e44-2a6c-4f3b-8e5d-1c0a9f7e6b32

node scripts/daybook-bridge.mjs status --workspace office --task-id <task id>
```

After you tick a task in Daily Tasks, `status` is `"completed"` and `completedAt` is the ISO time.

### Agents

```bash
node scripts/daybook-bridge.mjs create --workspace agents --agent Dot --title "Research flight options" --date 2026-12-18

node scripts/daybook-bridge.mjs status --workspace agents --task-id <task id>
```

### Comments (Agents space)

Every task in the Agents space has a **Comments** section in its details, where agents and you talk and give feedback. Agents post and read comments through the bridge; `comment` and `comments` default to `--workspace agents` and work in that space only.

```bash
node scripts/daybook-bridge.mjs comment --task-id <task id> --agent Claude --body "First draft is ready for review" \
  --request-id 5c9e2f17-8d4a-4b6e-a1f3-2e7d9c0b8a64

node scripts/daybook-bridge.mjs comments --task-id <task id>
```

```json
{ "version": 1, "id": "…", "ok": true, "result": { "taskId": "<task id>", "commentId": "<comment id>", "replayed": false } }
{ "version": 1, "id": "…", "ok": true, "result": { "taskId": "<task id>", "comments": [
  { "commentId": "…", "author": { "kind": "agent", "name": "Claude" }, "body": "First draft is ready for review", "createdAt": "…" },
  { "commentId": "…", "author": { "kind": "user", "name": "You" }, "body": "Thanks, ship it", "createdAt": "…" } ] } }
```

- Agents can comment on any task in the Agents space (created by an agent, typed in the app, or moved in). Up to 4000 characters.
- Replaying a `comment` with the same `--request-id` returns the same comment and never posts it twice; the same id with different text or agent is a `conflict`.
- Comments move with a task between spaces and are included in backups.

### Details

- **create** needs `--agent` (up to 60 letters, digits, spaces or `. _ - ( )`), `--title` and `--date` (the day the task is planned for, `YYYY-MM-DD`; Nudge has no separate due date). Optional: `--description`, `--start HH:mm`, `--estimate-minutes N` (omitted = no estimate), `--request-id`.
- **status** answers only for tasks the bridge created in the named workspace. If you move such a task to another space in the app, ask for its status with that space's name. A task in the other workspace, or one typed in the app, is `not_found`; there is no fallback to the other workspace.
- **Retries are safe:** rerunning a create with the same `--request-id` and the same values returns the same task, also after a restart, and never creates a second one. The same id with different values (including a different agent) is a `conflict`. Request ids are checked inside the named workspace only, so use a new id for every new request.
- The app rejects a request with a missing or unknown `workspace` before it opens any storage. Other invalid input returns `invalid_request` or `malformed_json`, and nothing is created.
- Exit codes: `0` ok, `1` error response, `2` usage problem, `3` no answer in time (default 30 s; `--timeout`). After a timeout the request stays queued; rerun the same command with the printed `--request-id` to collect the answer.
- `--dir PATH` or `DAYBOOK_BRIDGE_DIR` points the client at another bridge folder.
- Editing, completing or deleting tasks, reminders and repeating tasks are not supported through the bridge.

Protocol: `bridge/requests/<uuid>.json` holds `{ "version": 1, "id": "<uuid>", "workspace": "personal" | "office" | "agents", "type": "create_task" | "get_task_status" | "add_comment" | "list_comments", "params": { … } }` and Nudge writes `bridge/responses/<uuid>.json`. Writers must write a hidden temp file in `requests/` and rename it into place, so a partial request is never read. The folders are readable by your user only; any program running as you can use the bridge.

## Agents space: dry runs and Run Claude once

Each open ticket in the Agents space has two run actions in its details:

- **Dry run agents** (simulated): stub agents play a sample run on the ticket (Claude proposes, Codex finds a failure, Claude fixes up to twice, Codex verifies) and end at **Ready for your review** or **Needs your input**. Every step is a comment labelled **Simulated**. No real agent, command or repository is used.
- **Run Claude once** (real): one manual Claude Code run on the ticket.
  1. Set the billing repo folder once in Settings (Agents space, **Run Claude once**), plus a time limit (15 minutes by default).
  2. On a ticket, **Run Claude once…** shows the ticket, the billing repo path, the selected folder and the exact base revision (full SHA). It refuses Nudge's own folder, any folder that is not the configured billing repo, a folder inside a repo, and a done ticket.
  3. **Start run** runs Claude once in a disposable, detached Git worktree at that revision (removed afterwards), with the prompt on stdin, file tools only (`--allowedTools Read Glob Grep Edit Write`, `--disallowedTools Bash WebFetch WebSearch Task Agent NotebookEdit`, `--permission-mode acceptEdits`), the repo's own Claude settings and hooks ignored (`--setting-sources user`), no MCP servers, a cleaned environment, and the time limit.
  4. The diff (with the full diff saved under `<app data>/agent-runs/`) or the blocker is added to the ticket's comments.

  No retries, commits, pushes, merges or ticket changes. It uses your Claude account and its usage limits. One run at a time per ticket.
- **Build and test** (real, two agents): Claude builds, Codex tests, Nudge posts **Verified**, **Failed** or **Blocked** with the test evidence on the original ticket.
  1. The confirmation shows the ticket, billing repo, selected folder and exact base revision, and a **Check accounts** button that runs each tool's own read-only status (`claude auth status --json`, `codex login status`) and shows which account and billing route it uses. A tool that is missing, signed out or on an API key is refused; you tick that you checked both before **Start** is enabled.
  2. Claude builds once in a disposable checkout. Before it is removed, everything (new files included) is staged, the exact Git tree id is recorded and the patch is saved to `<app data>/agent-runs/<run>/`.
  3. Codex gets a fresh disposable checkout at the same revision with that patch applied; Nudge checks it is exactly Claude's tree (never the base) before Codex starts. Codex reads the ticket requirements and the patch in `.nudge/`, builds and tests, and writes `.nudge/test-report.json`.
  4. Nudge decides: **Verified** only if the checkout held the exact change at the confirmed revision, Codex did not edit proposed files or commit, it finished in time, and its report says pass, names the same repo, revision and change, and shows passing commands. A matching report that says fail is **Failed**; anything else is **Blocked**.

  Each agent runs under a macOS sandbox that blocks your home folder (the main checkout included) and /Volumes, except its own checkout and the tools' config and cache folders. API keys are never passed to either agent. No retries, commits, pushes, merges, QA tickets or ticket changes. Codex is launched as `codex exec --sandbox workspace-write --skip-git-repo-check -`; check those flags against your installed Codex before the first live run.

## Where your data lives

```
~/Library/Application Support/com.daybook.app/
├── daybook.db          Office workspace (SQLite)
├── personal.db         Personal workspace (SQLite)
├── agents.db           Agents workspace (SQLite)
├── attachments/        images attached to tasks
├── backups/            automatic copy taken before a restore
├── bridge/             task bridge inbox: requests/, responses/, rejected/
├── agent-runs/         full diffs from Run Claude once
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
├── src/bridge.rs     Task bridge file inbox (no database access)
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

- **Notifications fire only while Nudge is running,** either with the window open or from the menu bar. "Launch at startup" covers restarts.
- **In development** (`npm run tauri dev`), notifications appear as coming from Terminal. Build and install the app to see them as Nudge. Don't run the dev app and the installed app at the same time: they share the database, so every notification arrives twice.
- **Banners disappear after a few seconds.** To keep reminders on screen until you dismiss them, go to System Settings → Notifications → Nudge and set the alert style to Persistent.
- **Launch at startup** registers whichever build turned it on. Turn it on from the installed app, not from `tauri dev`.
- Image attachments are not included in JSON backups.
- Backup, restore, CSV export and search cover the workspace that is open.

## Hosted web app

The hosted build (`npm run web:build`) is the same app as on the Mac (`App.tsx`, screens, stores, domain rules) with Supabase as its storage (`src/data/repositories/supabase.ts`). The Mac app keeps its own local SQLite files; nothing syncs or imports between the two. What is verified, blocked or not yet built is listed in [docs/WEB_PARITY.md](docs/WEB_PARITY.md).

- **Access:** Postgres decides which spaces (Office, Personal, Agents) an account can read and write. The owner has all of them and grants or revokes any number per account in Settings → People and access.
- **Storage:** tasks are never kept in the browser. Before sign-in, or without a grant, `getRepositoriesFor` refuses to open anything.
- **Several devices:** changes arrive every 15 seconds and when the page gets focus. Edits to different fields are merged; a clash on the same field asks before replacing anything.
- **Tests:** the first `test:cloud` or `test:hosted` run downloads pinned Postgres, PostgREST and Playwright builds into `node_modules/.cache`. `test:hosted` needs Google Chrome.

### Stage before sharing

1. Use a **dedicated staging Supabase project**, with signup and anonymous sign-in disabled in Authentication settings. Apply the files in `supabase/migrations/` in order. They only add tables; the earlier pilot's tasks are not carried over. This is not a migration for any existing Nudge database. Keep the API's "Max rows" at 1000 or more.
2. Create test accounts through the Supabase dashboard, not through the web app. In the SQL editor, name the owner once:
   ```sql
   insert into nudge_private.app_owner (user_id)
   values ('<the owner’s Auth user UUID>');
   ```
   Other accounts start with no spaces; the owner grants them in the app. Do not use a service-role credential or put passwords in the repository, deployment variables, or logs.
3. Configure **only the staging web build** with `VITE_SUPABASE_URL=https://<project-ref>.supabase.co`, and `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…`. Leave these out of the existing desktop and normal browser-local builds. These two values are public client settings; authorisation is enforced in Postgres. Configure the Supabase Auth Site URL to the intended preview origin and keep allowed redirect URLs narrow.
4. In a separately identified Nudge Vercel project, use a **standard Vite project** (root `.`, build `npm run web:build`, output `dist`), not Vercel Services. If the import wizard proposes a Rust service named `src-tauri`, remove that service or exit Services mode. It is only the desktop wrapper and there is no Rust web entry point. `.vercelignore` excludes it from documented CLI source uploads, but is not a guarantee about Git import discovery. Verify the temporary preview before assigning a domain or importing data.

If import still tries to create Services, run `npm run web:prebuild` with the dedicated Supabase settings available to the build. The command produces only Build Output API v3 static files at `.nudge-web-preview/.vercel/output`; it will not link, upload, overwrite a previous artifact, or start a service. From that clean artifact folder, an authorised user can link the **verified Nudge project only**, and then run `vercel deploy --prebuilt` for a preview (do not use `--prod` for the first check). The CLI receives built files, not the repository or `src-tauri`. Do not link the existing portfolio project. See [Build Output API](https://vercel.com/docs/build-output-api), [standard project configuration](https://vercel.com/docs/project-configuration/vercel-json), [Services configuration](https://vercel.com/docs/services#top-level-configuration-in-services-mode), and [source exclusions](https://vercel.com/docs/deployments/vercel-ignore).

### Acceptance and rollback

- Run `npm run typecheck`, `npm test` and `npm run build`. After startup in a disposable local Supabase database, `supabase test db` can run the pgTAP checks under `supabase/tests`; don't point that command at a production app.
- With synthetic tasks, check a signed-out browser cannot see tasks, and that two accounts with different spaces see only their own, and that an account without spaces cannot enter at all.
- Sign in as the same test account in two independent browser profiles. Add a task in the phone viewport, open the second profile and complete it, then confirm both show it as completed after Refresh. Start editing from the older view on the first profile while the other device changes it: the old draft must not overwrite the newer version. Disable the network during a create and retry the same draft when connected; the request key prevents a duplicate for that draft while the screen is open.
- This staging flow has no offline edits, background mobile notifications, or automatic data import. To stop access, take the account's spaces away in Settings, or remove the preview. Existing Mac data and the portfolio site remain independent.
