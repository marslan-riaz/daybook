import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayView, draftOf, type PilotTask } from './model';

const task = (id: string, dueOn: string, completed = false): PilotTask =>
  ({ id, title: `Fake ${id}`, note: '', dueOn, completed, revision: 1 });

describe('hosted Daily Tasks view', () => {
  const tasks = [
    task('a', '2026-12-23'),
    task('b', '2026-12-23', true),
    task('c', '2026-12-20'),
    task('d', '2026-12-19', true),
    task('e', ''),
    task('f', '2026-12-24'),
  ];

  it('shows the day, counts and overdue only on today', () => {
    const today = dayView(tasks, '2026-12-23', '2026-12-23', 'all');
    expect(today.day.map((t) => t.id)).toEqual(['a', 'b']);
    expect([today.completed, today.total, today.percent]).toEqual([1, 2, 50]);
    expect(today.overdue.map((t) => t.id)).toEqual(['c']);
    expect(today.undated.map((t) => t.id)).toEqual(['e']);
    expect(dayView(tasks, '2026-12-24', '2026-12-23', 'all').overdue).toEqual([]);
  });

  it('filters the day and undated lists but keeps the day totals', () => {
    const pending = dayView(tasks, '2026-12-23', '2026-12-23', 'pending');
    expect(pending.day.map((t) => t.id)).toEqual(['a']);
    expect(pending.total).toBe(2);
    expect(dayView(tasks, '2026-12-23', '2026-12-23', 'completed').undated).toEqual([]);
  });

  it('starts an edit from the server copy without the revision', () => {
    expect(draftOf({ ...task('a', '2026-12-23'), note: 'n', revision: 7 })).toEqual({ title: 'Fake a', note: 'n', dueOn: '2026-12-23' });
  });
});

describe('hosted preview never uses local storage', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('refuses to open local repositories in the Personal web mode', async () => {
    vi.stubEnv('VITE_NUDGE_WEB_MODE', 'personal');
    vi.resetModules();
    const { getRepositoriesFor } = await import('@/data');
    await expect(getRepositoriesFor('personal')).rejects.toThrow('hosted Personal preview');
  });

  it('keeps the normal browser build unchanged', async () => {
    vi.stubEnv('VITE_NUDGE_WEB_MODE', '');
    vi.resetModules();
    const { isHostedPersonal } = await import('@/platform/runtime');
    expect(isHostedPersonal).toBe(false);
  });

  it('hosted screens import no local stores or storage', () => {
    const dir = join(process.cwd(), 'src/features/personal-cloud');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.tsx') || (f.endsWith('.ts') && !f.endsWith('.test.ts')))) {
      const source = readFileSync(join(dir, file), 'utf8');
      expect(source, file).not.toMatch(/from '@\/(stores|data)\b|localStorage|sessionStorage/);
    }
  });
});

describe('hosted preview without cloud config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('shows the setup error, not a login form or tasks', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '');
    vi.resetModules();
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: PersonalCloud } = await import('./PersonalCloud');
    const html = renderToStaticMarkup(createElement(PersonalCloud));
    expect(html).toContain('Cloud setup is missing or invalid');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('Add task');
  });
});
