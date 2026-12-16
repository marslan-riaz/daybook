# Handoff: All spaces, task pop-up, Nudge rename

These changes are already in the working tree. They were made and checked outside the Mac (browser build only), so finish them here.

## What changed

1. **All spaces page** (new route `overview`)
   - `src/features/overview/useOverviewData.ts`: loads every workspace through `getRepositoriesFor` (week tasks, overdue, reminders, custom reminder types, running timers, yesterday's tasks and note). Read-only.
   - `src/features/overview/OverviewPage.tsx`: totals row, a card per space (progress, Pending/Overdue/Due/Logged, Where you left off, running timer, Up next, week strip, Open →), and a combined Needs attention list. Open and row actions call `workspaceStore.switchTo`, then navigate (reminders also `focusReminder`).
   - `src/stores/uiStore.ts` (`'overview'` added to `Route`), `src/App.tsx` (renders it), `src/components/layout/Sidebar.tsx` ("All spaces" button above the workspace switcher).
2. **Task details as a pop-up**
   - `src/features/daily/TaskDetailPanel.tsx` now renders a Radix dialog (open while rendered; Esc, ✕ or outside click calls `select(null)`). Header shows the task title and source tag; move-to-space and timer sit side by side.
   - The side column was removed from `DailyPage.tsx`, `WeeklyPage.tsx`, `CalendarPage.tsx` and `CompletedPage.tsx`, so their lists and boards use the full width.
3. **Rename to Nudge** in everything the user sees: sidebar, `index.html`, `tauri.conf.json` (`productName`, window title), tray menu and notifications (`lib.rs`, `notify.rs`, `scheduler.rs`, `files.rs`), export and backup file names, Settings and Reminders copy, bridge messages, README, CLAUDE.md, `.env.example`. New bell mark in `Sidebar.tsx` and new `app-icon.svg`.
   - Kept as "daybook" on purpose: bundle id `com.daybook.app`, `daybook.db`, localStorage keys, backup format `daybook-backup`, `scripts/daybook-bridge.mjs`, the Rust crate name and the `DaybookNotificationDelegate` class. Do not rename these without a data migration.

Checked: `npm run typecheck` passes, `npm test` passes (135 tests), `vite build` succeeds.

## Still to do on the Mac

1. Regenerate the app icons from the new art: `npm run tauri icon app-icon.svg` (replaces `src-tauri/icons/*`). If the SVG is refused, export a 1024×1024 PNG first and pass that. Also replace `public/favicon.png` with a 64×64 export of `app-icon.svg`.
2. `npm run tauri dev` and check:
   - All spaces shows all three spaces with real data, and Open / Open task / Open reminder land in the right space and screen.
   - Clicking a task on Daily, Weekly, Calendar and Completed opens the pop-up; Esc and outside click close it; save, timer, repeat, attachments, duplicate, move and delete still work inside it.
   - Menu bar items read "Open Nudge" / "Quit Nudge"; the test notification says "Nudge notifications work".
   - Existing data still loads (bundle id unchanged).
3. `npm run tauri build` and confirm the bundle is `Nudge.app` with the bell icon.
4. Optional follow-ups noticed during review: Fri–Sun on the Weekly board can still need sideways scrolling on small windows; reminder type tags truncate in the Weekly "Reminders this week" list; "0 of 1 tasks" should be singular on the Dashboard; the Quick Import theme toggle sits lower than on other pages.
