import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCopy, refuseLive, report } from './dry-run.mjs';
import { planMigration } from './plan.mjs';
import { everything, id, makeMac, PNG, task } from './synthetic.mjs';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nudge-dry-run-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const EMPTY = { office: {}, personal: {}, agents: {} };
/** Two Macs with these rows, planned against an empty cloud (or the one given). */
const compare = (a, b, cloud = EMPTY, files = [{}, {}]) =>
  planMigration([readCopy('work', makeMac(join(dir, 'a'), a, files[0])), readCopy('home', makeMac(join(dir, 'b'), b, files[1]))], cloud);
const office = (table, ...rows) => ({ office: { [table]: rows } });
const prints = (folder) => readdirSync(folder, { recursive: true }).map(String).sort().filter((f) => statSync(join(folder, f)).isFile())
  .map((f) => [f, statSync(join(folder, f)).mtimeMs, createHash('sha256').update(readFileSync(join(folder, f))).digest('hex')]);

describe('what would be imported', () => {
  it('keeps every row, id and field; the same data on both Macs once', () => {
    const { rows, files } = everything();
    const plan = compare(rows, rows, EMPTY, [files, files]);
    expect([plan.conflicts, plan.problems, plan.notes]).toEqual([[], [], []]);
    expect(plan.ready).toBe(true);
    for (const [space, tables] of Object.entries(rows)) {
      for (const [table, list] of Object.entries(tables)) {
        for (const row of list.filter((r) => !['theme', 'billingRepoPath'].includes(r.key))) {
          const found = plan.imports.filter((e) => e.space === space && e.table === table && Object.entries(row).every(([k, v]) => e.row[k] === v));
          expect(found, `${space} ${table} ${row.id ?? row.key}`).toHaveLength(1);
        }
      }
    }
    expect(plan.counts['office/tasks']).toMatchObject({ rows: 3, import: 3, identicalOnBoth: 3 });
    expect(plan.personalSettings).toEqual([{ key: 'theme', values: [{ from: 'work', value: 'dark' }, { from: 'home', value: 'dark' }], differ: false }]);
    expect(plan.macSettings.map((s) => s.id)).toEqual(['billingRepoPath', 'billingRepoPath']);
  });

  it('is never ready without comparing the cloud', () => {
    expect(planMigration([readCopy('work', makeMac(join(dir, 'a')))], null).ready).toBe(false);
  });

  it('skips what the cloud already has and reports what differs there', () => {
    const same = { ...task(1), created_at: '2026-12-01T08:00:00+00:00', status: 'pending', description: '', notes: '', start_time: null, estimated_minutes: 0, actual_minutes: 0, priority: 'medium', category: '', completed_at: null, sort_order: 0, timer_started_at: null, series_id: null, occurrence_date: null, source: 'manual', agent_name: null, deleted_at: null };
    const plan = compare(office('tasks', task(1), task(2)), {}, { ...EMPTY, office: { tasks: [same, { ...same, id: id(2), title: 'Changed in the cloud' }] } });
    expect(plan.counts['office/tasks']).toMatchObject({ alreadyInCloud: 1, conflicts: 1, import: 0 });
    expect(plan.conflicts[0]).toMatchObject({ id: id(2), columns: ['title'], versions: [{ from: 'work', values: { title: 'Task 2' } }, { from: 'cloud', values: { title: 'Changed in the cloud' } }] });
  });
});

describe('conflicts list every version and choose none', () => {
  it('different fields, newer or not', () => {
    const plan = compare(office('tasks', task(1, { notes: 'one', updated_at: '2026-12-09T00:00:00.000Z' })), office('tasks', task(1, { notes: 'two', status: 'completed', completed_at: '2026-12-03T00:00:00.000Z' })));
    expect(plan.imports).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0].columns).toEqual(['notes', 'status', 'completed_at']);
    expect(plan.conflicts[0].versions.map((v) => [v.from, v.values.notes])).toEqual([['work', 'one'], ['home', 'two']]);
  });

  it('deleted on one Mac, kept on the other', () => {
    const plan = compare(office('tasks', task(1, { deleted_at: '2026-12-05T00:00:00.000Z' })), office('tasks', task(1)));
    expect(plan.conflicts[0].kind).toBe('deleted on work, kept elsewhere');
  });

  it('moved to another space on one Mac only', () => {
    const plan = compare({ office: { tasks: [task(1, { deleted_at: '2026-12-05T00:00:00.000Z' })] }, personal: { tasks: [task(1)] } }, office('tasks', task(1)));
    expect(plan.conflicts.map((c) => c.kind)).toContain('in different spaces: moved on one Mac only');
  });

  it('notes and settings of the same day or name', () => {
    const plan = compare({ office: { daily_notes: [{ note_date: '2026-12-02', note: 'a' }], settings: [{ key: 'workingDays', value: '1' }, { key: 'displayName', value: 'A' }] } }, { office: { daily_notes: [{ note_date: '2026-12-02', note: 'b' }], settings: [{ key: 'workingDays', value: '2' }, { key: 'displayName', value: 'B' }] } });
    expect(plan.conflicts.map((c) => c.table)).toEqual(['daily_notes', 'settings']);
    expect(plan.personalSettings).toMatchObject([{ key: 'displayName', differ: true }]);
    expect(plan.ready).toBe(false);
  });

  it('two copies of a repeating task on one date, which the cloud allows once', () => {
    const series = { id: id(900), title: 'R', kind: 'daily', start_date: '2026-12-01' };
    const copy = (n) => task(n, { title: 'R', series_id: id(900), occurrence_date: '2026-12-02' });
    const plan = compare({ office: { task_series: [series], tasks: [copy(1)] } }, { office: { task_series: [series], tasks: [copy(2)] } });
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]).toMatchObject({ kind: 'two copies of one repeating task on the same date', id: `${id(1)} / ${id(2)}` });
    expect(plan.imports.filter((e) => e.table === 'tasks').every((e) => e.waiting)).toBe(true);
  });

  it('holds back what belongs to a task in conflict', () => {
    const comment = { id: id(5), task_id: id(1), author_kind: 'user', author_name: 'x', body: 'b' };
    const plan = compare({ agents: { tasks: [task(1)], task_comments: [comment] } }, { agents: { tasks: [task(1, { title: 'Other' })] } });
    expect(plan.imports).toMatchObject([{ table: 'task_comments', waiting: true }]);
  });

  it('the same image record with different contents', () => {
    const path = `attachments/${id(1)}/${id(50)}.png`;
    const rows = { office: { tasks: [task(1)], task_attachments: [{ id: id(50), task_id: id(1), file_name: 'x.png', stored_path: path }] } };
    const plan = compare(rows, rows, EMPTY, [{ [path]: PNG }, { [path]: Buffer.from('other') }]);
    expect(plan.conflicts).toMatchObject([{ kind: 'different image contents' }]);
  });
});

describe('problems are listed, not repaired', () => {
  it('rows the cloud would refuse, missing links and images', () => {
    const at = (n) => `attachments/${id(1)}/${n}`;
    const image = (n, file) => ({ id: id(n), task_id: id(1), file_name: file, stored_path: at(file) });
    const plan = compare({ office: {
      tasks: [task(1), task(2, { start_time: '9:00' }), { ...task(3), id: 'old-id' }, task(4, { series_id: id(999), occurrence_date: '2026-12-02' })],
      task_attachments: [image(50, 'gone.png'), image(51, 'big.png')],
      task_comments: [{ id: id(6), task_id: id(777), author_kind: 'user', author_name: 'x', body: 'b' }],
    } }, {}, EMPTY, [{ [at('big.png')]: Buffer.alloc(6_000_000) }, {}]);
    const text = plan.problems.map((p) => p.problems.join()).join('\n');
    for (const part of ['start_time is not HH:mm: 9:00', 'id is not a UUID: old-id', 'repeat rule', 'image file is missing', 'too large for the cloud', 'its task']) expect(text).toContain(part);
    expect(plan.ready).toBe(false);
  });

  it('points out what may be the same thing entered twice, and keeps both', () => {
    const plan = compare(office('tasks', task(1, { title: 'Pay the bill' })), office('tasks', task(2, { title: 'pay the  bill!' })));
    expect(plan.notes).toMatchObject([{ title: 'Pay the bill' }]);
    expect(plan.imports).toHaveLength(2);
  });
});

describe('the copies are safe', () => {
  it('refuses the live data folder, directly or through a link', () => {
    const fake = join(dir, 'com.daybook.app');
    mkdirSync(fake);
    symlinkSync(fake, join(dir, 'innocent'));
    expect(() => refuseLive(fake)).toThrow('own data folder');
    expect(() => refuseLive(join(dir, 'innocent'))).toThrow('own data folder');
    expect(() => refuseLive(join(homedir(), 'Library/Application Support'))).toThrow('own data folder');
  });

  it('refuses a copy made while Nudge was running, or from another version', () => {
    const a = makeMac(join(dir, 'a'));
    writeFileSync(join(a, 'daybook.db-wal'), 'pending');
    expect(() => readCopy('work', a)).toThrow('while Nudge was running');
    rmSync(join(a, 'daybook.db-wal'));
    rmSync(join(a, 'agents.db'));
    expect(() => readCopy('work', a)).toThrow('agents.db is missing');
  });

  it('changes nothing in the copies, writes one private report and never replaces one', () => {
    const { rows, files } = everything();
    const [a, b] = [makeMac(join(dir, 'a'), rows, files), makeMac(join(dir, 'b'), office('tasks', task(2, { title: 'Differs' })))];
    writeFileSync(join(dir, 'cloud.json'), JSON.stringify(EMPTY));
    const before = [prints(a), prints(b)];
    const run = () => execFileSync(process.execPath, ['scripts/migration/dry-run.mjs', '--mac', `work=${a}`, '--mac', `home=${b}`, '--cloud', join(dir, 'cloud.json'), '--out', join(dir, 'out')], { encoding: 'utf8', stdio: 'pipe' });
    expect(run()).toContain('Nothing was imported');
    expect([prints(a), prints(b)]).toEqual(before);
    const text = readFileSync(join(dir, 'out/report.md'), 'utf8');
    expect(text).toContain('**Not ready:** 1 conflicts, 0 problems');
    expect(text).toContain('"title":"Differs"');
    expect(statSync(join(dir, 'out/report.md')).mode & 0o077).toBe(0);
    expect(run).toThrow('already exists');
    expect(report(planMigration([readCopy('work', a)], EMPTY), ['work'])).toContain('**Ready:**');
  });
});
