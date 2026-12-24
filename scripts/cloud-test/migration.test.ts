import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readCopy } from '../migration/dry-run.mjs';
import { planMigration, TABLES } from '../migration/plan.mjs';
import { everything, makeMac, PNG } from '../migration/synthetic.mjs';
import { startStack, type Stack } from './stack.mjs';

/**
 * Checks the dry run's claim that a ready plan fits the cloud. The import below exists only in this
 * test, for a throwaway database; the dry-run tool cannot import.
 */
let stack: Stack;
let dir: string;
beforeAll(async () => {
  stack = await startStack();
  dir = mkdtempSync(join(tmpdir(), 'nudge-migration-'));
});
afterAll(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});
const cloud = async () => (await stack.db.query(readFileSync('scripts/migration/cloud-export.sql', 'utf8'))).rows[0].cloud;

it('a ready plan is accepted by the cloud schema and comes back identical, images included', async () => {
  const { rows, files } = everything();
  const mac = readCopy('work', makeMac(join(dir, 'a'), rows, files));
  const plan = planMigration([mac], await cloud());
  expect(plan.ready).toBe(true);
  expect(plan.imports.length).toBeGreaterThan(12);

  const db = stack.connect('postgres');
  const client = await db.connect();
  await client.query('begin');
  for (const { space, table, row } of plan.imports as { space: string; table: keyof typeof TABLES; row: Record<string, unknown> }[]) {
    const columns = TABLES[table].columns.filter((c) => c !== 'stored_path' && !(table === 'settings' && c === 'updated_at'));
    const values = columns.map((c) => (c === 'until_replied' ? Boolean(row[c]) : row[c]));
    await client.query(`insert into public.${TABLES[table].cloud} (workspace_id, ${columns.join(', ')}) values ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')})`, [space, ...values]);
    if (table === 'task_attachments') await client.query('insert into public.nudge_attachment_files values ($1, $2, $3)', [space, row.id, `data:image/png;base64,${PNG.toString('base64')}`]);
  }
  await client.query('commit');
  client.release();
  await db.end();

  const after = planMigration([mac], await cloud());
  expect(after.conflicts).toEqual([]);
  expect(after.imports).toEqual([]);
  expect(after.counts['office/tasks']).toMatchObject({ rows: 3, alreadyInCloud: 3 });
  // Times are kept too, not only content.
  const { rows: times } = await stack.db.query('select created_at, updated_at from nudge_tasks where title like $1', ['Every field%']);
  expect(times.map((t: { created_at: Date; updated_at: Date }) => [t.created_at.toISOString(), t.updated_at.toISOString()])).toEqual([['2026-11-30T05:06:07.089Z', '2026-12-02T10:11:12.345Z']]);
});
