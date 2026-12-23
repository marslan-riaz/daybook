import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const src = join(process.cwd(), 'src');

/** Files reachable from `entry` through static imports only. */
function staticImports(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) return;
    for (const [, target] of readFileSync(file, 'utf8').matchAll(/^(?:import|export) (?!type )[^;]*?'((?:@\/|\.)[^']+)'/gms)) {
      const base = target.startsWith('@/') ? join(src, target.slice(2)) : join(dirname(file), target);
      const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((path) => existsSync(path) && statSync(path).isFile());
      expect(found, `${target} in ${file}`).toBeDefined();
      visit(found!);
    }
  };
  visit(join(src, entry));
  return [...seen].map((file) => relative(src, file));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('hosted storage', () => {
  it('refuses to open anything before sign-in, instead of falling back to the browser', async () => {
    vi.stubEnv('VITE_NUDGE_WEB_MODE', 'personal');
    vi.resetModules();
    const { getRepositoriesFor, availableWorkspaces } = await import('@/data');
    await expect(getRepositoriesFor('personal')).rejects.toThrow('Sign in');
    expect(availableWorkspaces()).toEqual([]);
  });

  it('opens only the granted spaces, starting with the last one used', async () => {
    vi.stubEnv('VITE_NUDGE_WEB_MODE', 'personal');
    vi.resetModules();
    const data = await import('@/data');
    const preferences = { getAll: async () => ({}), set: async () => {} };
    const open = vi.fn((id: string) => ({ id }) as never);
    data.connectHosted({ workspaces: ['personal', 'agents'], open, preferences }, 'agents');
    expect(data.getActiveWorkspace()).toBe('agents');
    expect(data.availableWorkspaces().map((w) => w.id)).toEqual(['personal', 'agents']);
    await expect(data.getRepositoriesFor('office')).rejects.toThrow('do not have access');
    expect(open).not.toHaveBeenCalled();
    data.connectHosted({ workspaces: ['personal'], open, preferences }, 'office');
    expect(data.getActiveWorkspace()).toBe('personal');
  });

  it('keeps the normal browser build unchanged', async () => {
    vi.stubEnv('VITE_NUDGE_WEB_MODE', '');
    vi.resetModules();
    const { isHosted } = await import('@/platform/runtime');
    const { availableWorkspaces } = await import('@/data');
    expect(isHosted).toBe(false);
    expect(availableWorkspaces().map((w) => w.id)).toEqual(['office', 'personal', 'agents']);
  });

  it('loads the app and its stores only after the storage is connected', () => {
    const files = staticImports('personal-entry.tsx');
    expect(files).toContain('data/repositories/supabase.ts');
    expect(files).not.toContain('App.tsx');
    expect(files.filter((file) => file.startsWith('stores/'))).toEqual(['stores/accountStore.ts']);
    expect(files.filter((file) => /repositories\/(local|sqlite)/.test(file))).toEqual([]);
  });

  it('keeps Supabase out of the Mac app', () => {
    expect(staticImports('App.tsx').filter((file) => /supabase|data\/hosted/.test(file))).toEqual([]);
  });
});

describe('hosted app without cloud config', () => {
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
