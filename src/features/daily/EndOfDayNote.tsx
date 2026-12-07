import { useEffect, useRef, useState } from 'react';
import { getRepositories } from '@/data';
import type { DateKey } from '@/domain/types';

/** "Where I'm leaving off" note for one day. Saved when the field loses focus. */
export function EndOfDayNote({ date, onSaved }: { date: DateKey; onSaved: () => void }) {
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const savedValue = useRef('');

  useEffect(() => {
    let cancelled = false;
    setStatus('idle');
    getRepositories()
      .then(({ notes }) => notes.get(date))
      .then((found) => {
        if (cancelled) return;
        savedValue.current = found?.note ?? '';
        setNote(savedValue.current);
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
    };
  }, [date]);

  const save = async () => {
    if (note === savedValue.current) return;
    try {
      const { notes } = await getRepositories();
      await notes.save(date, note);
      savedValue.current = note;
      setStatus('saved');
      onSaved();
    } catch {
      setStatus('error');
    }
  };

  return (
    <section aria-labelledby="eod-head" className="rounded-[8px] bg-panel p-7 shadow-sheet">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <label id="eod-head" htmlFor="eod-note" className="font-display text-lg font-semibold tracking-[-0.02em]">
          End-of-day note
        </label>
        <span className="text-[13px] text-muted" role="status">
          {status === 'saved' ? 'Saved' : status === 'error' ? <span className="text-urg">Could not save the note. Try again.</span> : 'Shown on tomorrow’s Dashboard'}
        </span>
      </div>
      <textarea
        id="eod-note"
        rows={3}
        value={note}
        placeholder="Where are you leaving off? What should tomorrow start with?"
        onChange={(e) => {
          setNote(e.target.value);
          setStatus('idle');
        }}
        onBlur={() => void save()}
        className="mt-3 block w-full resize-y border-0 border-b border-line bg-transparent px-0 pb-2 text-[17px] leading-[1.6] text-text placeholder:text-muted focus-visible:border-focus focus-visible:outline-none"
      />
    </section>
  );
}
