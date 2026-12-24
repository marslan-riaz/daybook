// Synthetic Mac data folders for the tests, made with the app's own SQLite migrations.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { SPACES } from './plan.mjs';

const migrations = fileURLToPath(new URL('../../src-tauri/migrations/', import.meta.url));
export const T = '2026-12-01T08:00:00.000Z';
export const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** `rows`: { office: { tasks: [{...}] } }. Times default to T. Returns the folder. */
export function makeMac(folder, rows = {}, files = {}) {
  mkdirSync(folder, { recursive: true });
  for (const [file, space] of Object.entries(SPACES)) {
    const db = new DatabaseSync(join(folder, file));
    db.exec('pragma foreign_keys = off');
    for (const m of readdirSync(migrations).sort()) db.exec(readFileSync(join(migrations, m), 'utf8'));
    for (const [table, list] of Object.entries(rows[space] ?? {})) {
      const columns = db.prepare(`pragma table_info(${table})`).all().map((c) => c.name);
      for (const given of list) {
        const row = { ...given };
        for (const c of ['created_at', 'updated_at']) if (columns.includes(c) && !(c in row)) row[c] = T;
        const keys = Object.keys(row);
        db.prepare(`insert into ${table} (${keys.join(', ')}) values (${keys.map(() => '?').join(', ')})`).run(...Object.values(row));
      }
    }
    db.close();
  }
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), contents);
  }
  return folder;
}

export const task = (n, more = {}) => ({ id: id(n), title: `Task ${n}`, task_date: '2026-12-02', week_start: '2026-11-30', ...more });

/** One of everything, with every column filled in. */
export function everything() {
  const series = { id: id(900), title: 'Repeats', description: 'd', notes: 'n', start_time: '09:00', estimated_minutes: 15, priority: 'low', category: 'c', kind: 'days', interval_days: 2, weekdays: '1,3', start_date: '2026-12-01', end_date: '2027-01-01', deleted_at: null };
  const full = { id: id(1), title: 'Every field | عربي\nline', description: 'desc', notes: 'notes', task_date: '2026-12-02', week_start: '2026-11-30', start_time: '08:30', estimated_minutes: 90, actual_minutes: 45, priority: 'urgent', category: 'Billing', status: 'completed', completed_at: '2026-12-02T10:11:12.345Z', sort_order: 1766.5, timer_started_at: null, series_id: id(900), occurrence_date: '2026-12-02', source: 'agent', agent_name: 'Claude', created_at: '2026-11-30T05:06:07.089Z', updated_at: '2026-12-02T10:11:12.345Z', deleted_at: null };
  const path = `attachments/${id(1)}/${id(50)}.png`;
  return {
    rows: {
      office: {
        task_series: [series],
        tasks: [full, task(2, { task_date: null, timer_started_at: '2026-12-03T06:00:00.000Z' }), task(3, { deleted_at: '2026-12-04T06:00:00.000Z' })],
        task_attachments: [{ id: id(50), task_id: id(1), file_name: 'shot.png', stored_path: path }],
        daily_notes: [{ note_date: '2026-12-02', note: 'Left off here' }],
        reminder_types: [{ id: id(60), name: 'Call' }],
        reminders: [{ id: id(61), title: 'Follow up', type: id(60), notes: 'n', next_due_date: '2026-12-05', due_time: '14:00', repeat_kind: 'interval', repeat_interval: 3, until_replied: 1, status: 'active', last_sent_at: '2026-12-02T09:00:00.000Z', snoozed_until: '2026-12-05T15:00' }],
        leaves: [{ id: id(70), start_date: '2026-12-10', end_date: '2026-12-11', kind: 'sick', note: 'n' }],
        settings: [{ key: 'workingDays', value: '1,2,3' }, { key: 'theme', value: 'dark' }],
      },
      personal: { tasks: [task(10)] },
      agents: {
        tasks: [task(20)],
        agent_runs: [{ id: id(80), task_id: id(20), kind: 'dry_run', status: 'ready_for_review', started_at: T, finished_at: T }],
        task_comments: [{ id: id(81), task_id: id(20), author_kind: 'agent', author_name: 'Codex', body: 'Done', request_id: 'r-1', run_id: id(80) }],
        bridge_requests: [{ request_id: id(82), kind: 'create_task', payload: '{"a":1}', task_id: id(20) }],
        settings: [{ key: 'billingRepoPath', value: '/some/folder' }],
      },
    },
    files: { [path]: PNG },
  };
}
