import { ImagePlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { validateRule } from '@/domain/recurrence';
import { emptyDraft, validateDraft } from '@/domain/tasks';
import type { RepeatRule, TaskDraft } from '@/domain/types';
import { pickImages, type PickedImage } from '@/platform/files';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';
import { RepeatPicker } from './RepeatPicker';
import { TaskFields } from './TaskFields';

/** The Add task dialog. Opened from anywhere via `useUiStore().openAddTask(date)`; a null date adds to the week's Unscheduled column. */
export function TaskFormDialog() {
  const addTaskFor = useUiStore((s) => s.addTaskFor);
  const close = useUiStore((s) => s.closeAddTask);
  const defaultMinutes = useSettingsStore((s) => s.defaultTaskMinutes);
  const addTask = useTaskStore((s) => s.addTask);
  const addRepeatingTask = useTaskStore((s) => s.addRepeatingTask);
  const select = useTaskStore((s) => s.select);
  const selectedDate = useTaskStore((s) => s.selectedDate);

  const [draft, setDraft] = useState<TaskDraft>(() => emptyDraft());
  const [images, setImages] = useState<PickedImage[]>([]);
  const [repeat, setRepeat] = useState<RepeatRule | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Start from a clean form every time the dialog opens.
  useEffect(() => {
    if (addTaskFor !== null) {
      setDraft({ ...emptyDraft(addTaskFor.date, defaultMinutes), weekStart: addTaskFor.weekStart });
      setImages([]);
      setRepeat(null);
      setProblems([]);
    }
  }, [addTaskFor, defaultMinutes]);

  const submit = async () => {
    const found = [
      ...validateDraft({ ...draft, title: draft.title.trim() }),
      ...(repeat && draft.taskDate ? validateRule(repeat) : []),
    ];
    setProblems(found);
    if (found.length > 0) return;
    setSaving(true);
    const task = repeat && draft.taskDate ? await addRepeatingTask(draft, repeat, images) : await addTask(draft, images);
    setSaving(false);
    // Closed meanwhile, or opened again for another task or space: leave that form alone.
    if (useUiStore.getState().addTaskFor !== addTaskFor) return;
    if (!task) {
      setProblems(['The task could not be saved. Please try again.']);
      return;
    }
    if (task.taskDate === selectedDate) select(task.id);
    close();
  };

  const addImages = async () => {
    try {
      const picked = await pickImages();
      setImages((current) => [...current, ...picked]);
    } catch (error) {
      setProblems([`Could not open the image picker: ${error instanceof Error ? error.message : String(error)}`]);
    }
  };

  return (
    <Dialog open={addTaskFor !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent title="Add task">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <TaskFields draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} autoFocusTitle />

          <RepeatPicker value={draft.taskDate ? repeat : null} date={draft.taskDate} onChange={setRepeat} />

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-muted">Images</span>
            {images.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {images.map((image, index) => (
                  <li key={`${image.name}-${index}`} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{image.name}</span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${image.name}`}
                      onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                    >
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            <Button variant="default" className="self-start" onClick={() => void addImages()}>
              <ImagePlus size={15} aria-hidden="true" />
              Attach images
            </Button>
          </div>

          {problems.length > 0 ? (
            <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
              {problems.join(' ')}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Adding…' : 'Add task'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
