import { afterEach, describe, expect, it, vi } from 'vitest';

/** Loads the app's modules as the Mac app would, with a stand-in for the native side that records every call. */
async function mac(mode: unknown, unreadable = false) {
  const calls: string[] = [];
  const invoke = vi.fn(async (command: string) => {
    calls.push(command);
    return null;
  });
  vi.resetModules();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke, transformCallback: () => 1 }, __NUDGE_MODE__: mode, __NUDGE_MODE_UNREADABLE__: unreadable });
  const [runtime, data, background, bridge, agents, files] = await Promise.all([
    import('./runtime'),
    import('@/data'),
    import('./background'),
    import('./bridge'),
    import('./agentRun'),
    import('./files'),
  ]);
  return { calls, runtime, data, background, bridge, agents, files };
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const summary = { date: '2026-12-24', pending: 1, overdue: 0 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('storage mode of the Mac app', () => {
  it('is local only when the native side clearly says so', async () => {
    expect((await mac('local')).runtime.isMacLocal).toBe(true);
    for (const unclear of [undefined, null, '', 'LOCAL', 'cloud']) {
      const { runtime } = await mac(unclear);
      expect([runtime.isMacLocal, runtime.isMacCloud, runtime.isHosted]).toEqual([false, true, true]);
    }
  });

  it('knows when cloud mode is only because the choice could not be read', async () => {
    expect((await mac('cloud')).runtime.macModeUnreadable).toBe(false);
    expect((await mac('cloud', true)).runtime.macModeUnreadable).toBe(true);
  });

  it('keeps using SQLite, the bridge and the runners in local mode', async () => {
    const { calls, runtime, data, bridge, agents, background } = await mac('local');
    expect(runtime.isHosted).toBe(false);
    expect(bridge.bridgeAvailable).toBe(true);
    expect(agents.desktopLauncher.available).toBe(true);
    await data.getRepositoriesFor('office').catch(() => {});
    expect(calls.filter((c) => c.startsWith('plugin:sql|')).length).toBeGreaterThan(0);
    await background.updateDaySummary(summary);
    expect(calls).toContain('update_day_summary');
    await background.clearCloudNotifications({ pause: true });
    expect(calls).not.toContain('clear_cloud_notifications');
  });
});

describe('cloud mode', () => {
  it('opens nothing before sign-in, and never this Mac’s data', async () => {
    const { calls, data } = await mac('cloud');
    for (const id of ['office', 'personal', 'agents'] as const) await expect(data.getRepositoriesFor(id)).rejects.toThrow('Sign in');
    await expect(data.getPreferences()).rejects.toThrow('Sign in');
    data.connectHosted({ workspaces: ['agents'], open: () => ({}) as never, preferences: {} as never });
    await expect(data.getRepositoriesFor('office')).rejects.toThrow('do not have access');
    expect(calls).toEqual([]);
  });

  it('does not use the bridge, the runners or this Mac’s image folder', async () => {
    const { calls, bridge, agents, files } = await mac('cloud');
    bridge.onBridgeRequest(() => {});
    await bridge.respondToBridge('x', '{}', '{}');
    expect(agents.desktopLauncher.available).toBe(false);
    await expect(agents.desktopLauncher.preflight('/x', '/x')).rejects.toThrow();
    expect(await agents.desktopLauncher.claudePath()).toBeNull();
    const image = 'data:image/png;base64,AAAA';
    expect(await files.saveAttachmentFile('t', { name: 'x.png', source: image })).toBe(image);
    expect(await files.attachmentUrl(image)).toBe(image);
    await files.deleteAttachmentFile(image);
    await settle();
    expect(calls).toEqual([]);
  });

  it('sends notifications only between confirmed access and sign-out', async () => {
    const { calls, background } = await mac('cloud');
    const push = async () => {
      await background.updateDaySummary(summary);
      await background.setReminderAlerts([]);
      await background.setWorkCalendar({ quietOnDaysOff: true, workingDays: [1], leaves: [] });
      return calls.splice(0);
    };
    expect(await push()).toEqual([]);
    background.allowCloudNotifications();
    expect(await push()).toEqual(['update_day_summary', 'set_reminder_alerts', 'set_work_calendar']);
    // One of several spaces taken away: cleared, then the rest is sent again.
    await background.clearCloudNotifications({ pause: false });
    expect(await push()).toEqual(['clear_cloud_notifications', 'update_day_summary', 'set_reminder_alerts', 'set_work_calendar']);
    // Signed out: cleared, and work still under way cannot bring anything back.
    await background.clearCloudNotifications({ pause: true });
    expect(await push()).toEqual(['clear_cloud_notifications']);
  });
});
