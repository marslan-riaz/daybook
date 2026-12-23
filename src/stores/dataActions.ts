import { getActiveWorkspace, getRepositories } from '@/data';
import { workspaceInfo } from '@/domain/workspaces';
import { backupCounts, makeBackup, parseBackup, type BackupFile } from '@/domain/backup';
import { allTasksTable, toCsv } from '@/domain/exportTable';
import { todayKey } from '@/domain/time';
import { openTextFile, saveFile, writeSafetyBackup } from '@/platform/files';
import { useLeaveStore } from './leaveStore';
import { useReminderStore } from './reminderStore';
import { useSettingsStore } from './settingsStore';
import { useTaskStore } from './taskStore';

/** Backup, restore and CSV export. Each returns a message for the user or throws. */

const JSON_FILTER = { name: 'Nudge backup', extensions: ['json'], mime: 'application/json' };
const encode = (text: string) => new TextEncoder().encode(text);

async function currentBackup(): Promise<BackupFile> {
  const { backup } = await getRepositories();
  return makeBackup(await backup.exportAll());
}

/** Saves everything as a JSON file the user chooses. */
export async function backUpToFile(): Promise<string | null> {
  const file = await currentBackup();
  const saved = await saveFile(`Nudge ${workspaceInfo(getActiveWorkspace()).label} backup ${todayKey()}.json`, encode(JSON.stringify(file, null, 2)), JSON_FILTER);
  if (!saved) return null;
  const counts = backupCounts(file.data);
  return `Backed up ${counts.tasks} tasks, ${counts.reminders} reminders, ${counts.notes} notes and ${counts.leaves} leaves to ${saved}`;
}

/** Step 1 of a restore: pick and check a file. Nothing is changed yet. */
export async function pickBackup(): Promise<BackupFile | null> {
  const text = await openTextFile(JSON_FILTER);
  return text === null ? null : parseBackup(text);
}

/** Step 2: keeps a safety copy of the current data, replaces it with the backup, reloads every screen. */
export async function restoreBackup(file: BackupFile): Promise<string> {
  // One workspace for the whole restore, even if another is opened meanwhile.
  const { backup } = await getRepositories();
  const safety = await writeSafetyBackup(JSON.stringify(makeBackup(await backup.exportAll())));
  await backup.replaceAll(file.data);
  await Promise.all([
    useTaskStore.getState().refresh(),
    useReminderStore.getState().load(),
    useSettingsStore.getState().load(),
    useLeaveStore.getState().load(),
  ]);
  useTaskStore.setState((s) => ({ version: s.version + 1, selectedTaskId: null }));
  const counts = backupCounts(file.data);
  return (
    `Restored ${counts.tasks} tasks, ${counts.reminders} reminders and ${counts.notes} notes.` +
    (safety ? ` Your previous data was saved to ${safety}` : '')
  );
}

/** All tasks (not deleted) as CSV, for Excel or other tools. */
export async function exportTasksCsv(): Promise<string | null> {
  const { backup } = await getRepositories();
  const tasks = (await backup.exportAll()).tasks.filter((t) => !t.deletedAt);
  // A byte-order mark makes Excel read the file as UTF-8 (Arabic and other non-Latin text).
  const csv = '﻿' + toCsv(allTasksTable(tasks));
  const saved = await saveFile(`Nudge ${workspaceInfo(getActiveWorkspace()).label} tasks ${todayKey()}.csv`, encode(csv), { name: 'CSV', extensions: ['csv'], mime: 'text/csv' });
  return saved ? `Exported ${tasks.length} tasks to ${saved}` : null;
}
