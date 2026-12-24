# The Mac app in cloud mode

The Mac app keeps its data in one of two places. You choose in **Settings, Where your tasks are kept**; nothing else changes it.

| | This Mac only (default) | Cloud |
| --- | --- | --- |
| Data | SQLite files on the Mac | The same Supabase project as the web app |
| Sign-in | None | Same account and spaces as the web app |
| Local agent bridge, Run Claude once, Build and test | Work | Off. They would get around the cloud's access rules |
| Reminders | From this Mac's tasks | From the spaces the account may open |
| Images | Files in the app's folder | In the cloud, up to 5 MB each |

- Switching restarts Nudge. Nothing is copied, uploaded or deleted, in either direction. While one is in use, the other's tasks are not shown and its reminders do not notify.
- Cloud mode never uses the SQLite files: they are not opened. Signed out means the sign-in screen; no network means an error and a retry. A missing mode file means local; one that is damaged, or that macOS will not let Nudge read, means cloud, so a fault ends at the sign-in screen. That screen says so, and “Use this Mac only” makes the choice again.
- Changes from elsewhere arrive within 15 seconds while the window is visible, and about once a minute while it is hidden. There is no offline editing.
- Signing out clears reminders and Notification Center at once, also offline. If access to a space is taken away, its reminders go at the next check.
- A build needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` when it is made. Without them it offers local mode only.

## Limits

- Losing access is noticed only while Nudge runs and has a network. Offline, reminders already loaded still fire. After a quit, what is already in Notification Center stays until Nudge runs again.
- Before macOS 14 the system pauses a hidden window, so the checks may wait until it is shown.
- The session is kept in the app's web storage, as in a browser, not in the Keychain.
- Signing out offline signs out this Mac, but the server cannot be told to end that session.

## Tests

`npm run test:native` runs the real app next to the web app in Chrome, both on a throwaway Postgres. It uses a separate build with its own app id, `com.daybook.app.cloudtest`, in a home folder of its own under `/private/tmp`, deleted afterwards. It rebuilds that app unless the bundle is of the current commit, and prints the commit and the bundle's checksum. That build prints notifications instead of showing them.

# Moving two Macs' existing tasks: dry-run plan

**Nothing here imports anything, and no import tool exists.** This compares and reports, so that you can decide first.

1. On each Mac, quit Nudge from the menu bar (check that only one copy was running), then copy the folder `~/Library/Application Support/com.daybook.app` somewhere private and give the copy another name. The originals stay as they are.
2. Bring both copies to one Mac over a private route. They contain all task text and images.
3. Optional but needed for a "ready" result: run `scripts/migration/cloud-export.sql` on the cloud database. It only reads. Save its one JSON value to a file.
4. Run:

   ```
   node scripts/migration/dry-run.mjs --mac work=/path/copy1 --mac home=/path/copy2 --cloud export.json --out /path/new-report-folder
   ```

5. Read `report.md`, decide each conflict, and correct problems in the app. Then make new copies and run it again until it says **Ready**.

The tool opens the copies read-only. It refuses Nudge's own folder (also through a link), a copy made while Nudge was running, another version's tables or columns, and an existing report folder. The report contains task text and is readable only by you.

## What it does with each row

Rows are matched by space and id. Ids, spaces, every field, original times, repeat rules, deleted rows, comments, runs and images are kept as they are.

| Found | Result |
| --- | --- |
| On one Mac only | To import |
| The same on both Macs, or already in the cloud | Once, or skipped |
| Same id, any field or image differs | **Conflict**, every version shown. The newer one is not preferred |
| Deleted on one, kept on the other | **Conflict** |
| Moved to another space on one Mac only | **Conflict** |
| Two copies of a repeating task on one date; two end-of-day notes for one date; two comments from one request | **Conflict**: the cloud allows one |
| Belongs to a row in conflict | Waits for that decision |
| Missing image, over about 5 MB, broken link between rows, or a value the cloud refuses | **Problem**, not repaired |
| Same title and date, different ids | Noted as a possible duplicate. Both kept |
| Theme, name, time format, date order, week start | One value per account in the cloud. Choose if the Macs differ |
| Billing repository folder, Claude time limit | Stay on the Mac |

## Before any real import (each needs your approval)

1. Both Macs on the same Nudge version, and the cloud migrations applied.
2. A **Ready** report from fresh copies, and a cloud backup taken just before.
3. An import tool, written and reviewed separately. It must run in one transaction, only insert, stop on any id that already exists, and be rehearsed on a non-production database.
4. A dry run afterwards that shows every row as already in the cloud. Then switch each Mac to cloud mode, and keep its SQLite files.
