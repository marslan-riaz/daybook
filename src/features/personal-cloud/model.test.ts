import { describe, expect, it, vi } from 'vitest';
import { createIntent, emptyDraft, mapTask, validateDraft } from './model';
import { configurePilot } from './repository';

describe('Personal web pilot input', () => {
  it('normalizes a title and sends no fake date for an undated task', () => {
    expect(validateDraft({ ...emptyDraft, title: '  Phone task  ' }))
      .toEqual({ title: 'Phone task', note: '', dueOn: null });
  });
  it('rejects empty and oversized fields before a network request', () => {
    expect(() => validateDraft(emptyDraft)).toThrow('title');
    expect(() => validateDraft({ ...emptyDraft, title: 'x'.repeat(161) })).toThrow('title');
    expect(() => validateDraft({ ...emptyDraft, title: 'Valid', note: 'x'.repeat(2001) })).toThrow('note');
  });
  it('keeps a real local calendar day; does not roll over invalid dates', () => {
    expect(validateDraft({ ...emptyDraft, title: 'valid', dueOn: '2028-02-29' }).dueOn).toBe('2028-02-29');
    for (const date of ['2027-02-29', '2028-13-01', '0000-05-03', '2028-1-01']) {
      expect(() => validateDraft({ ...emptyDraft, title: 'valid', dueOn: date })).toThrow('valid due date');
    }
  });
  it('reuses the request ID on retry, but not when the draft changes', () => {
    const uuid = vi.fn().mockReturnValueOnce('request-one').mockReturnValueOnce('request-two');
    const input = validateDraft({ ...emptyDraft, title: 'Phone task' });
    const first = createIntent(undefined, input, uuid);
    expect(createIntent(first, input, uuid)).toBe(first);
    const second = createIntent(first, { ...input, note: 'Changed' }, uuid);
    expect(second.id).toBe('request-two');
    expect(uuid).toHaveBeenCalledTimes(2);
  });
  it('maps a server-confirmed completion and revision', () => {
    expect(mapTask({ id: '1', title: 'Task', note: '', due_on: null, completed_at: '2026-12-23T00:00:00Z', revision: 2 }))
      .toEqual({ id: '1', title: 'Task', note: '', dueOn: '', completed: true, revision: 2 });
  });
  it('fails closed on missing config, secret keys and non-Supabase origins', () => {
    expect(configurePilot(undefined, undefined)).toBeNull();
    expect(configurePilot('https://fixture.supabase.co', 'sb_secret_test_not_a_key')).toBeNull();
    expect(configurePilot('https://fixture.supabase.co.example.test', 'sb_publishable_test_not_a_key')).toBeNull();
    expect(configurePilot('http://fixture.supabase.co', 'sb_publishable_test_not_a_key')).toBeNull();
    expect(configurePilot('https://fixture.supabase.co/log', 'sb_publishable_test_not_a_key')).toBeNull();
  });
});
