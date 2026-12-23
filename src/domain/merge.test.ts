import { describe, expect, it } from 'vitest';
import { mergeEdits } from './merge';

describe('mergeEdits', () => {
  const base = { title: 'a', notes: 'n', minutes: 30 };
  it('keeps edits and takes newer values for untouched fields', () => {
    expect(mergeEdits(base, { ...base, title: 'mine' }, { ...base, minutes: 60 })).toEqual({
      merged: { title: 'mine', notes: 'n', minutes: 60 },
      conflicts: [],
    });
  });
  it('reports a field both sides changed, unless they agree', () => {
    expect(mergeEdits(base, { ...base, title: 'mine', notes: 'same' }, { ...base, title: 'theirs', notes: 'same' })).toEqual({
      merged: { title: 'mine', notes: 'same', minutes: 30 },
      conflicts: ['title'],
    });
  });
});
