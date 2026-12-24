# Web parity with the Mac app

The hosted web app runs the same `App.tsx`, screens, stores and domain rules as the Mac app. Only the storage differs: `src/data/repositories/supabase.ts` instead of `sqlite.ts`. The Mac app can use that storage too: see [MAC_CLOUD.md](MAC_CLOUD.md).

**Verified** means exercised against a real local Postgres 17 and PostgREST with synthetic accounts (`npm run test:cloud`, 63 tests) or by clicking through the hosted build in Chrome (`npm run test:hosted`, 80 checks). **Built, not separately checked** means it is the shared Mac code on the new storage, without its own hosted check. Nothing has been run against a real Supabase project.

## Screens and features

| Feature | Status | Notes |
| --- | --- | --- |
| Sign in, sign out, signed-out access | Verified | Locally a stand-in plays Supabase Auth. Real Supabase Auth: **blocked** until a test project exists |
| Spaces per account, enforced in Postgres | Verified | Two accounts with different grants, one with none; every table and function |
| Owner grants and revokes spaces | Verified | Settings, People and access. Applies to open sessions at once; screens follow within 15 seconds |
| New accounts and workers | Verified | A new account has no spaces. Granted Agents, a worker reads and writes Agents only. No worker is connected |
| Personal tasks from the pilot web app | Verified | Same ids, text, dates and completion. Upgrade, undo, repeat and backup restore rehearsed with synthetic data; see [RELEASE.md](RELEASE.md) |
| Switching space with a save in flight | Verified | New tasks, edits, failed edits, end-of-day note, late lists |
| Dashboard, All spaces | Verified | |
| Daily Tasks: all task fields, timer, complete, reopen | Verified | |
| Daily Tasks: move to today, move to next day, duplicate, delete, filter, sort | Verified | |
| Images on tasks | Verified | Up to 5 MB each, stored in Postgres |
| Move a task to another space | Verified | With notes, time, images and comments. Also several at once |
| Weekly Tasks, drag and drop | Verified | Mouse. Days stack on phones |
| Calendar month and week, drag to reschedule | Verified | Touch (hold, then drag). Phone month cells show marks only |
| Search | Verified | Current space, as on the Mac |
| Completed Tasks | Verified | |
| Quick Import with duplicate check | Verified | An interrupted import says how much got in |
| Reminders: add, mark as sent, got a reply | Verified | |
| Reminders: snooze, reschedule, pause, resume, edit, delete, add an own type | Verified | |
| Settings: rename or delete a reminder type | Built, not separately checked | Renaming is tested at storage level |
| Repeating tasks | Verified | Make a task repeat; one copy per date, also from two devices |
| Edit "this and following", stop repeating | Verified | |
| Delete "this and following", change a repeat rule | Built, not separately checked | |
| Leave and working days | Verified | Editing and deleting leave: storage level |
| End-of-day note | Verified | Asks before replacing a note changed on another device |
| Settings: theme, name | Verified | Follow the account, not the browser |
| Settings: 24-hour time, default duration | Verified | |
| Settings: date order, week start | Built, not separately checked | |
| Backup, Excel and CSV export | Verified | Downloads |
| Restore | Verified | **Owner only** in the hosted app, because it replaces the space for everyone in it. All or nothing. The safety copy is a download |
| Comments and dry run (Agents) | Verified | The dry run is simulated, as on the Mac |
| Changes from other devices | Verified | Two signed-in browser sessions, add on one and complete on the other. Checked every 15 seconds and on focus. Edits to different fields merge; a clash asks |
| Phone layout, 390 and 320 px | Verified | Every screen, week view and task details. Also 768 and 1320 px |

## Mac-only behaviour

| On the Mac | In the browser |
| --- | --- |
| Planning notification and reminder alerts | **Needs a browser equivalent; not yet built.** Due counts show in the menu and on the Dashboard while Nudge is open. Alerts while a tab is open are possible; alerts with the browser closed need a push service |
| Launch at startup, menu bar | Cannot work in a browser. Settings says so and shows no switches |
| ⌘1 / ⌘2 / ⌘3 to switch space | Browsers keep these for tabs. Use the switcher; the hint is hidden |
| Task bridge for local agents | Cannot work: it reads files on the Mac. The hosted app has no agent connection yet |
| Run Claude once, Build and test | Cannot work: they use folders and tools on the Mac. The task pop-up says so |

## Known limits

- Mac data and hosted data are separate. Nothing syncs or imports between them.
- Only the owner's pilot tasks are carried over. Another pilot member's tasks stay in the pilot table, since Personal can be shared.
- Changes made of several steps (repeat rules, "this and following", moving a task) are not one transaction. If the connection drops in between, some steps may be done: a moved task can be in both spaces, never in neither.
- Lists assume Supabase's default API limit of 1000 rows per request. Do not set "Max rows" lower.
- Only an online connection works; there is no offline mode.
