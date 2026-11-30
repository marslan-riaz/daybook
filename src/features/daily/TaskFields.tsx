import { useId } from 'react';
import { DurationInput } from '@/components/DurationInput';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';
import { PRIORITY_LABEL, TITLE_MAX } from '@/domain/tasks';
import { PRIORITIES, type TaskDraft } from '@/domain/types';

interface TaskFieldsProps {
  draft: TaskDraft;
  onChange: (patch: Partial<TaskDraft>) => void;
  autoFocusTitle?: boolean;
}

/** The editable fields of a task. Used by both the Add dialog and the detail panel. */
export function TaskFields({ draft, onChange, autoFocusTitle }: TaskFieldsProps) {
  const priorityLabelId = useId();
  return (
    <div className="flex flex-col gap-4">
      <Field label="Task title">
        <Input
          value={draft.title}
          maxLength={TITLE_MAX}
          autoFocus={autoFocusTitle}
          placeholder="What do you need to do?"
          onChange={(e) => onChange({ title: e.target.value })}
        />
      </Field>

      <Field label="Description">
        <Textarea
          rows={4}
          value={draft.description}
          placeholder="Details, steps, links. Paragraphs are kept."
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Date (empty = Unscheduled)">
          <Input
            type="date"
            value={draft.taskDate ?? ''}
            onChange={(e) => onChange({ taskDate: e.target.value || null })}
          />
        </Field>
        <Field label="Start time (optional)">
          <Input
            type="time"
            value={draft.startTime ?? ''}
            onChange={(e) => onChange({ startTime: e.target.value || null })}
          />
        </Field>
        <DurationInput
          label="Estimated"
          value={draft.estimatedMinutes}
          onChange={(estimatedMinutes) => onChange({ estimatedMinutes })}
        />
        <DurationInput
          label="Actual"
          value={draft.actualMinutes}
          onChange={(actualMinutes) => onChange({ actualMinutes })}
        />
      </div>

      <Field label="Category or project">
        <Input
          value={draft.category}
          maxLength={60}
          placeholder="e.g. Work"
          onChange={(e) => onChange({ category: e.target.value })}
        />
      </Field>

      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted" id={priorityLabelId}>
          Priority
        </span>
        <div role="radiogroup" aria-labelledby={priorityLabelId} className="grid grid-cols-4 gap-1.5">
          {PRIORITIES.map((priority) => (
            <Button
              key={priority}
              role="radio"
              aria-checked={draft.priority === priority}
              size="sm"
              variant={draft.priority === priority ? 'selected' : 'default'}
              className="px-0"
              onClick={() => onChange({ priority })}
            >
              {PRIORITY_LABEL[priority]}
            </Button>
          ))}
        </div>
      </div>

      <Field label="Notes">
        <Textarea
          rows={2}
          value={draft.notes}
          placeholder="Anything to remember"
          onChange={(e) => onChange({ notes: e.target.value })}
        />
      </Field>
    </div>
  );
}
