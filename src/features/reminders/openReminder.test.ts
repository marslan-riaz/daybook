// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRepositories } from '@/data';
import { sentLabelFor } from '@/domain/reminders';
import { shiftDateKey, todayKey } from '@/domain/time';
import type { ReminderDraft } from '@/domain/types';
import { UpcomingReminders } from '@/features/dashboard/UpcomingReminders';
import { useReminderStore } from '@/stores/reminderStore';
import { useUiStore } from '@/stores/uiStore';
import { ReminderFormDialog } from './ReminderFormDialog';
import { RemindersPage } from './RemindersPage';

// Synthetic reminders in jsdom's in-memory localStorage. jsdom does not turn Enter/Space on a
// button into a click, so keyboard support is covered by requiring a real, focusable <button>.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const today = todayKey();
const draft = (title: string, patch: Partial<ReminderDraft> = {}): ReminderDraft => ({
  title,
  type: 'email',
  notes: '',
  nextDueDate: today,
  dueTime: '09:30',
  repeatKind: 'none',
  repeatInterval: 1,
  untilReplied: false,
  ...patch,
});

const DUE = draft('Synthetic due item', { notes: 'Ask about the sample', repeatKind: 'daily', untilReplied: true, type: 'meeting' });
const UPCOMING = draft('Synthetic upcoming item', { nextDueDate: shiftDateKey(today, 3), dueTime: '14:00' });
const FINISHED = draft('Synthetic finished item', { notes: 'Closed already' });

let root: Root;
let host: HTMLElement;

const stored = () => JSON.stringify({ ...window.localStorage });
const dialog = () => document.querySelector<HTMLElement>('[role=dialog]');
const row = (title: string) => [...host.querySelectorAll('li')].find((li) => li.textContent?.includes(title))!;
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text)!;
const titleButton = (title: string) => button(row(title), title);

const click = async (element: Element) => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    (element as HTMLElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const field = (name: string) => {
  const label = [...dialog()!.querySelectorAll('label')].find((l) => l.textContent?.startsWith(name))!;
  return label.querySelector<HTMLInputElement>('input, textarea, select')!;
};

async function render(screen: () => unknown) {
  await act(async () => {
    root.render(createElement(Fragment, null, createElement(screen as typeof RemindersPage), createElement(ReminderFormDialog)));
    await useReminderStore.getState().load();
  });
}

beforeEach(async () => {
  window.localStorage.clear();
  const { reminders } = await getRepositories();
  await reminders.create(DUE);
  await reminders.create(UPCOMING);
  const finished = await reminders.create(FINISHED);
  await reminders.update(finished.id, { status: 'done' });
  useUiStore.setState({ editingReminder: null, addReminderFor: null });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('opening a reminder from the Reminders screen', () => {
  beforeEach(async () => {
    await render(RemindersPage);
    await click(button(host, 'Finished'));
  });

  it.each([DUE, UPCOMING, FINISHED])('opens $title with its own details and changes nothing', async (item) => {
    const before = stored();
    await click(titleButton(item.title));

    expect(dialog()?.textContent).toContain('Edit reminder');
    expect(field('What to follow up on').value).toBe(item.title);
    expect(field('Next due').value).toBe(item.nextDueDate);
    expect(field('Time').value).toBe(item.dueTime);
    expect(field('Repeat').value).toBe(item.repeatKind);
    expect(field('Notes').value).toBe(item.notes);
    expect(useUiStore.getState().editingReminder?.type).toBe(item.type);

    await click(button(dialog()!, 'Close'));
    expect(dialog()).toBeNull();
    expect(stored()).toBe(before);
  });

  it('opens from the row background too', async () => {
    await click(row(UPCOMING.title));
    expect(field('What to follow up on').value).toBe(UPCOMING.title);
  });

  it('gives each reminder a focusable native button, which the browser activates with Enter and Space', () => {
    for (const item of [DUE, UPCOMING, FINISHED]) {
      const target = titleButton(item.title);
      expect(target.tagName).toBe('BUTTON');
      expect(target.type).toBe('button');
      expect(target.getAttribute('aria-haspopup')).toBe('dialog');
      target.focus();
      expect(document.activeElement).toBe(target);
    }
  });

  it.each(['Cancel', 'Close', 'Escape'])('leaves the reminder unchanged when edits are abandoned with %s', async (way) => {
    const before = stored();
    await click(titleButton(DUE.title));
    const input = field('What to follow up on');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Typed but never saved');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('Typed but never saved');

    if (way === 'Escape') {
      await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    } else {
      await click(button(dialog()!, way));
    }
    expect(dialog()).toBeNull();
    expect(stored()).toBe(before);

    await click(titleButton(DUE.title));
    expect(field('What to follow up on').value).toBe(DUE.title);
  });

  it('marks as sent and records a reply without opening the dialog', async () => {
    const before = stored();
    await click(button(row(DUE.title), sentLabelFor(DUE.type)));
    expect(dialog()).toBeNull();
    expect(stored()).not.toBe(before);

    await click(button(row(DUE.title), 'Got a reply'));
    expect(dialog()).toBeNull();
    expect(useReminderStore.getState().reminders.find((r) => r.title === DUE.title)?.status).toBe('replied');
  });

  it('keeps the three-dot menu and its inline panels to themselves', async () => {
    const before = stored();
    const trigger = () => button(row(DUE.title), `More actions for ${DUE.title}`);
    const menuItem = (label: string) => button(document.querySelector('[role=menu]')!, label);

    await click(trigger());
    expect(document.querySelector('[role=menu]')).not.toBeNull();
    expect(dialog()).toBeNull();

    // A press on the row only dismisses the open menu; the next one opens the reminder.
    await click(row(DUE.title));
    expect(document.querySelector('[role=menu]')).toBeNull();
    expect(dialog()).toBeNull();

    for (const [item, close] of [['Reschedule…', 'Cancel'], ['Delete…', 'Keep']]) {
      await click(trigger());
      await click(menuItem(item));
      await click(row(DUE.title).querySelector('[data-own-click]')!);
      expect(dialog()).toBeNull();
      await click(button(row(DUE.title), close));
      expect(dialog()).toBeNull();
    }
    expect(stored()).toBe(before);

    // Edit in the menu still opens the same dialog.
    await click(trigger());
    await click(menuItem('Edit…'));
    expect(field('What to follow up on').value).toBe(DUE.title);
  });
});

describe('the same row on the Dashboard', () => {
  beforeEach(() => render(UpcomingReminders));

  it('opens the clicked reminder without changing it', async () => {
    const before = stored();
    await click(titleButton(UPCOMING.title));
    expect(field('What to follow up on').value).toBe(UPCOMING.title);
    expect(stored()).toBe(before);
  });

  it('keeps the ✓ control to itself', async () => {
    await click(button(row(DUE.title), `${sentLabelFor(DUE.type)}: ${DUE.title}`));
    expect(dialog()).toBeNull();
  });
});
