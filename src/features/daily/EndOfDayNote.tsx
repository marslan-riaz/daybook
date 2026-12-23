import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { getRepositories } from '@/data';
import { ChangedElsewhereError } from '@/domain/merge';
import type { DateKey } from '@/domain/types';
import { useTaskStore } from '@/stores/taskStore';

/** "Where I'm leaving off" note for one day. Saved when the field loses focus. */
export function EndOfDayNote({ date, onSaved }: { date: DateKey; onSaved: () => void }) {
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'saved' | 'error' | 'changed'>('idle');
  const savedValue = useRef('');
  const shown = useRef({ date, note });
  shown.current.note = note;
  /** Saves run one after another, so a second one never races the first. */
  const saves = useRef<Promise<void>>(Promise.resolve());
  const version = useTaskStore((s) => s.version);

  useEffect(() => {
    let cancelled = false;
    const newDay = shown.current.date !== date;
    // A newer copy from another device must not wipe what is being typed.
    if (!newDay && shown.current.note !== savedValue.current) return;
    shown.current.date = date;
    if (newDay) setStatus('idle');
    getRepositories()
      .then(({ notes }) => notes.get(date))
      .then((found) => {
        if (cancelled) return;
        if (!newDay && shown.current.note !== savedValue.current) return;
        savedValue.current = found?.note ?? '';
        setNote(savedValue.current);
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
    };
  }, [date, version]);

  const save = () => {
    if (note === savedValue.current) return;
    // Taken now: switching space right after must not send the note to the other one.
    const repos = getRepositories();
    saves.current = saves.current.then(async () => {
      if (note === savedValue.current) return;
      try {
        await (await repos).notes.save(date, note);
        if (shown.current.date === date) {
          savedValue.current = note;
          setStatus('saved');
        }
        onSaved();
      } catch (error) {
        setStatus(error instanceof ChangedElsewhereError ? 'changed' : 'error');
      }
    });
  };

  const loadNewer = async () => {
    try {
      const found = await (await getRepositories()).notes.get(date);
      savedValue.current = found?.note ?? '';
      setNote(savedValue.current);
      setStatus('idle');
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
      {status === 'changed' ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-end gap-2 rounded-[8px] bg-high-bg px-3 py-2.5">
          <span className="flex-1 basis-[220px] text-[13px] text-high">This note changed on another device. Yours is not saved yet.</span>
          <Button size="sm" onClick={save}>
            Replace it with mine
          </Button>
          <Button size="sm" variant="primary" onClick={() => void loadNewer()}>
            Load the newer one
          </Button>
        </div>
      ) : null}
      <textarea
        id="eod-note"
        rows={3}
        value={note}
        placeholder="Where are you leaving off? What should tomorrow start with?"
        onChange={(e) => {
          setNote(e.target.value);
          setStatus('idle');
        }}
        onBlur={save}
        className="mt-3 block w-full resize-y border-0 border-b border-line bg-transparent px-0 pb-2 text-[17px] leading-[1.6] text-text placeholder:text-muted focus-visible:border-focus focus-visible:outline-none"
      />
    </section>
  );
}
