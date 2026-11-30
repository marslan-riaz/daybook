import { Repeat } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { getRepositories } from '@/data';
import { describeRule, ruleOf, validateRule } from '@/domain/recurrence';
import type { RepeatRule, Task, TaskSeries } from '@/domain/types';
import { useTaskStore } from '@/stores/taskStore';
import { RepeatPicker } from './RepeatPicker';

/** Shows how a task repeats, and lets the user make it repeat, change the rule, or stop it. */
export function RepeatSection({ task }: { task: Task }) {
  const { setRepeat, stopRepeating } = useTaskStore();
  const version = useTaskStore((s) => s.version);
  const [series, setSeries] = useState<TaskSeries | null>(null);
  const [editing, setEditing] = useState<RepeatRule | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);

  const date = task.occurrenceDate ?? task.taskDate;

  useEffect(() => {
    let cancelled = false;
    setEditing(null);
    setConfirmStop(false);
    setProblem(null);
    if (!task.seriesId) {
      setSeries(null);
      return;
    }
    void getRepositories()
      .then((repos) => repos.series.get(task.seriesId as string))
      .then((found) => !cancelled && setSeries(found));
    return () => {
      cancelled = true;
    };
  }, [task.id, task.seriesId, version]);

  const ended = series !== null && date !== null && series.endDate !== null && series.endDate <= date;
  const repeating = series !== null && !ended;

  const apply = async () => {
    if (!editing) return;
    const found = validateRule(editing);
    if (found.length > 0) {
      setProblem(found.join(' '));
      return;
    }
    if (await setRepeat(task, editing)) setEditing(null);
  };

  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-line px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Repeat size={14} className="text-muted" aria-hidden="true" />
        <span className="flex-1 text-[13px]">
          {repeating && series ? (
            <>
              <span className="font-medium">{describeRule(ruleOf(series), series.startDate)}</span>
              <span className="text-muted"> · since {series.startDate}</span>
            </>
          ) : ended ? (
            <span className="text-muted">Repeat stopped after this task</span>
          ) : (
            <span className="text-muted">Does not repeat</span>
          )}
        </span>
        {editing === null && !confirmStop ? (
          <>
            <Button
              size="sm"
              disabled={!date}
              onClick={() =>
                setEditing(repeating && series ? ruleOf(series) : { kind: 'weekdays', intervalDays: 1, weekdays: [] })
              }
            >
              {repeating ? 'Change' : 'Make it repeat'}
            </Button>
            {repeating ? (
              <Button size="sm" onClick={() => setConfirmStop(true)}>
                Stop repeating
              </Button>
            ) : null}
          </>
        ) : null}
      </div>

      {confirmStop ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 text-xs text-muted">Keep this task and remove later ones that are not done?</span>
          <Button size="sm" onClick={() => setConfirmStop(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="danger" onClick={() => void stopRepeating(task).then(() => setConfirmStop(false))}>
            Stop repeating
          </Button>
        </div>
      ) : null}

      {editing ? (
        <div className="flex flex-col gap-2">
          <RepeatPicker
            value={editing}
            date={date}
            onChange={(rule) => {
              setProblem(null);
              setEditing(rule ?? { kind: 'daily', intervalDays: 1, weekdays: [] });
            }}
          />
          {repeating ? (
            <span className="text-xs text-muted">Applies from this task on. Earlier tasks keep the old schedule.</span>
          ) : null}
          {problem ? <span className="text-xs text-urg">{problem}</span> : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => void apply()}>
              Apply
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
