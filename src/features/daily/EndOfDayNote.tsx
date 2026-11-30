import { useEffect, useRef, useState } from 'react';
import { Textarea } from '@/components/ui/field';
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
    <section className="flex flex-col gap-2 rounded-[14px] border border-line bg-panel p-4 shadow-card">
      <label htmlFor="eod-note" className="text-sm font-semibold">
        End-of-day note
      </label>
      <p className="m-0 text-xs text-muted">
        Write where you are leaving off. The next morning the Dashboard shows it with what you completed.
      </p>
      <Textarea
        id="eod-note"
        rows={3}
        value={note}
        placeholder="Where am I leaving off today?"
        onChange={(e) => {
          setNote(e.target.value);
          setStatus('idle');
        }}
        onBlur={() => void save()}
      />
      <span className="text-xs text-muted" role="status">
        {status === 'saved' ? 'Saved' : status === 'error' ? 'Could not save the note. Try again.' : ''}
      </span>
    </section>
  );
}
