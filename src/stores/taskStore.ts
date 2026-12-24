import { create } from 'zustand';
import { getActiveWorkspace, getRepositories, getRepositoriesFor, type Repositories } from '@/data';
import { ChangedElsewhereError } from '@/domain/merge';
import type { WorkspaceId } from '@/domain/workspaces';
import { moveTaskBetween } from './workspaceMove';
import { runDryRun, type DryRunResult } from './dryRun';
import { checkClaudeRun, startClaudeRun, type ClaudeCheck, type ClaudeRunResult } from './claudeRun';
import { desktopLauncher, type AgentLauncher } from '@/platform/agentRun';
import type { ClaudePreflight } from '@/domain/claudeRun';
import type { AccountStatus } from '@/domain/buildTest';
import { startBuildAndTest, type BuildTestResult } from './buildTest';
import { claudeBuilder, codexTester, type BuilderAgent, type TesterAgent } from '@/platform/buildTest';
import type { DryRunScenario } from '@/domain/dryRun';
import { commentProblem, userAuthorName } from '@/domain/comments';
import { useSettingsStore } from './settingsStore';
import {
  changedTemplateFields,
  occurrencesBetween,
  normalizeRule,
  seriesDraft,
  templateFromDraft,
  validateRule,
} from '@/domain/recurrence';
import { draftFromTask, emptyDraft, normalizeDraft, validateDraft, withWeekStart } from '@/domain/tasks';
import { elapsedSeconds, shiftDateKey, todayKey, weekStartOf } from '@/domain/time';
import type { DateKey, RepeatRule, Task, TaskDraft, TaskPatch } from '@/domain/types';
import { saveAttachmentFile, type PickedImage } from '@/platform/files';
import { currentWorkCalendar, ensureOccurrences, listOverdue, mergeOnMove } from './occurrences';
import { plannedDate } from '@/domain/workCalendar';

/** Patch fields that only place a task; a patch with nothing else is a pure move. */
const MOVE_FIELDS = new Set(['taskDate', 'weekStart', 'sortOrder']);

/** For a repeating task: change only this occurrence, or this and the ones after it. */
export type SeriesScope = 'one' | 'following';

interface TaskState {
  /** The day shown in Daily Tasks. */
  selectedDate: DateKey;
  tasks: Task[];
  /** Pending tasks dated before today. */
  overdue: Task[];
  selectedTaskId: string | null;
  loading: boolean;
  error: string | null;
  /** Bumped after every change so other views (Dashboard) know to reload. */
  version: number;

  setDate: (date: DateKey) => Promise<void>;
  /** False when the latest data could not be shown (offline, or overtaken by a newer refresh). */
  refresh: () => Promise<boolean>;
  select: (id: string | null) => void;
  clearError: () => void;

  addTask: (draft: TaskDraft, images?: PickedImage[]) => Promise<Task | null>;
  /** `basedOn`: the task as shown when the user edited it (see `TaskRepository.update`). */
  updateTask: (id: string, patch: TaskPatch, basedOn?: Task) => Promise<boolean>;
  toggleComplete: (task: Task) => Promise<void>;
  removeTask: (id: string) => Promise<void>;
  duplicateTask: (task: Task) => Promise<void>;
  moveTask: (task: Task, date: DateKey) => Promise<void>;
  /** Moves a task to another workspace (Office, Personal, Agents), keeping all its fields and images. */
  moveToWorkspace: (task: Task, workspace: WorkspaceId) => Promise<boolean>;
  /** Posts the user's comment on a task. Returns false (with `error` set) if it could not be saved. */
  addComment: (taskId: string, body: string) => Promise<boolean>;
  removeComment: (commentId: string) => Promise<void>;
  /** Plays a simulated dry run of stub agents on an open task (see src/stores/dryRun.ts). */
  startDryRun: (taskId: string, scenario: DryRunScenario) => Promise<DryRunResult>;
  /** "Run Claude once", step 1: checks the ticket and folder and reads the base revision. Starts nothing. */
  checkClaudeRun: (taskId: string, selectedFolder: string, launcher?: AgentLauncher) => Promise<ClaudeCheck>;
  /**
   * Build and test, after the user confirmed the ticket, folder, revision and both accounts:
   * Claude builds, Codex tests, the verdict goes on the ticket (see src/stores/buildTest.ts).
   */
  runBuildAndTest: (
    confirmed: { taskId: string; selected: string; preflight: ClaudePreflight; accounts: AccountStatus[] },
    agents?: { builder: BuilderAgent; tester: TesterAgent },
  ) => Promise<BuildTestResult>;
  /** Step 2, after the user confirmed what step 1 showed: one real Claude run (see src/stores/claudeRun.ts). */
  runClaudeOnce: (
    confirmed: { taskId: string; selected: string; preflight: ClaudePreflight },
    launcher?: AgentLauncher,
  ) => Promise<ClaudeRunResult>;
  /** Moves several tasks to another workspace, one after another. A task that fails is skipped and counted. */
  moveManyToWorkspace: (taskIds: string[], workspace: WorkspaceId) => Promise<{ moved: number; failed: number }>;
  /** Puts a task on a day (or Unscheduled when `taskDate` is null) at a position. Used by the weekly board. */
  placeTask: (id: string, taskDate: DateKey | null, weekStart: DateKey, sortOrder: number) => Promise<boolean>;
  /** Creates unscheduled tasks for a week, in the given order. Returns how many were added. */
  addWeeklyTasks: (
    items: { title: string; estimatedMinutes: number; priority: Task['priority'] }[],
    weekStart: DateKey,
  ) => Promise<number>;
  startTimer: (task: Task) => Promise<void>;
  stopTimer: (task: Task) => Promise<void>;

  /** Creates the series and its first occurrence (images go to that first task). */
  addRepeatingTask: (draft: TaskDraft, rule: RepeatRule, images?: PickedImage[]) => Promise<Task | null>;
  /** Saves an edit. With `following`, the changed fields also go to the series and to later pending occurrences. */
  saveTask: (task: Task, draft: TaskDraft, scope: SeriesScope) => Promise<boolean>;
  /**
   * Makes a task repeat, or changes the rule of its series from this occurrence on.
   * Earlier occurrences keep the old rule.
   */
  setRepeat: (task: Task, rule: RepeatRule) => Promise<boolean>;
  /** Ends the series after this occurrence; later pending occurrences are removed. */
  stopRepeating: (task: Task) => Promise<boolean>;
  /** Deletes this occurrence, or this one and every later pending occurrence (ending the series). */
  removeWithScope: (task: Task, scope: SeriesScope) => Promise<void>;
  /** Creates missing occurrences of repeating tasks in a range (today onward). */
  ensureRange: (from: DateKey, to: DateKey) => Promise<void>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Minutes to add when a timer stops: at least 1 so a short session is not lost. */
const timerMinutes = (startIso: string) => Math.max(1, Math.round(elapsedSeconds(startIso) / 60));

/**
 * Attaches images to a task just created. The task exists by now, so a failure is reported and
 * not thrown: "could not be saved" would make the user add the task a second time.
 */
async function attachImages(repos: Repositories, task: Task, images: PickedImage[]): Promise<string | null> {
  const problems: string[] = [];
  for (const image of images) {
    try {
      await repos.attachments.add(task.id, image.name, await saveAttachmentFile(task.id, image));
    } catch (error) {
      problems.push(`${image.name}: ${message(error)}`);
    }
  }
  return problems.length > 0 ? `The task was added, but not every image. ${problems.join(' ')}` : null;
}

export const useTaskStore = create<TaskState>((set, get) => {
  /** Counts refreshes, so an answer that arrives after a newer one was asked for is dropped. */
  let latestRefresh = 0;

  /** Runs a change, then reloads. Any failure is shown to the user instead of thrown. */
  const mutate = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      const result = await work();
      await get().refresh();
      set((s) => ({ version: s.version + 1, error: null }));
      return result;
    } catch (error) {
      // Show the other device's version, so the user can decide again.
      if (error instanceof ChangedElsewhereError) {
        await get().refresh();
        set((s) => ({ version: s.version + 1 }));
      }
      set({ error: message(error) });
      return null;
    }
  };

  return {
    selectedDate: todayKey(),
    tasks: [],
    overdue: [],
    selectedTaskId: null,
    loading: false,
    error: null,
    version: 0,

    async setDate(date) {
      set({ selectedDate: date, selectedTaskId: null });
      await get().refresh();
    },

    async refresh() {
      const request = ++latestRefresh;
      const workspace = getActiveWorkspace();
      // Over a network an answer can arrive after the user switched day or workspace. Showing it
      // would put one workspace's tasks under another's name.
      const current = () => request === latestRefresh && getActiveWorkspace() === workspace;
      set({ loading: true });
      try {
        const repos = await getRepositories();
        const { tasks } = repos;
        const date = get().selectedDate;
        const today = todayKey();
        await ensureOccurrences(repos, date < today ? today : date, date < today ? today : date);
        const [dayTasks, overdue] = await Promise.all([tasks.listByDate(date), listOverdue(repos, todayKey())]);
        if (!current() || get().selectedDate !== date) return false;
        set({ tasks: dayTasks, overdue, loading: false });
        return true;
      } catch (error) {
        if (current()) set({ loading: false, error: message(error) });
        return false;
      }
    },

    select: (id) => set({ selectedTaskId: id }),
    clearError: () => set({ error: null }),

    async addTask(draft, images = []) {
      const clean = normalizeDraft(draft);
      const problems = validateDraft(clean);
      if (problems.length > 0) {
        set({ error: problems.join(' ') });
        return null;
      }
      let imageProblem: string | null = null;
      const added = await mutate(async () => {
        const repos = await getRepositories();
        const task = await repos.tasks.create(clean);
        imageProblem = await attachImages(repos, task, images);
        return task;
      });
      if (imageProblem) set({ error: imageProblem });
      return added;
    },

    async updateTask(id, patch, basedOn) {
      const result = await mutate(async () => {
        const repos = await getRepositories();
        // A repeating task moved onto a day that already has its copy is merged, not doubled.
        if (patch.taskDate !== undefined) {
          const task = await repos.tasks.get(id);
          const pureMove = Object.keys(patch).every((k) => MOVE_FIELDS.has(k));
          if (task && (await mergeOnMove(repos, task, patch.taskDate, pureMove)) === 'merged') {
            if (get().selectedTaskId === id) set({ selectedTaskId: null });
            return task;
          }
        }
        return repos.tasks.update(id, withWeekStart(patch), basedOn);
      });
      return result !== null;
    },

    async moveToWorkspace(task, workspace) {
      if (workspace === getActiveWorkspace()) return false;
      const moved = await mutate(async () => moveTaskBetween(await getRepositories(), await getRepositoriesFor(workspace), task.id));
      if (moved && get().selectedTaskId === task.id) set({ selectedTaskId: null });
      return moved !== null;
    },

    async addComment(taskId, body) {
      const problem = commentProblem(body);
      if (problem) {
        set({ error: problem });
        return false;
      }
      const authorName = userAuthorName(useSettingsStore.getState().displayName);
      const added = await mutate(async () =>
        (await getRepositories()).comments.add({ taskId, authorKind: 'user', authorName, body: body.trim() }),
      );
      return added !== null;
    },

    async removeComment(commentId) {
      await mutate(async () => (await getRepositories()).comments.remove(commentId));
    },

    async checkClaudeRun(taskId, selectedFolder, launcher = desktopLauncher) {
      if (getActiveWorkspace() !== 'agents') return { ok: false, reason: 'Run Claude once works on Agents tickets only.' };
      return checkClaudeRun(await getRepositories(), launcher, taskId, useSettingsStore.getState().billingRepoPath, selectedFolder);
    },

    async runBuildAndTest(confirmed, agents = { builder: claudeBuilder, tester: codexTester }) {
      if (getActiveWorkspace() !== 'agents') return { started: false, reason: 'Build and test works on Agents tickets only.' };
      const { billingRepoPath, claudeTimeoutMinutes } = useSettingsStore.getState();
      const bump = () => set((s) => ({ version: s.version + 1 }));
      try {
        const result = await startBuildAndTest(
          await getRepositories(),
          agents.builder,
          agents.tester,
          { ...confirmed, configured: billingRepoPath, timeoutSecs: claudeTimeoutMinutes * 60 },
          bump,
        );
        if (!result.started) set({ error: result.reason });
        return result;
      } catch (error) {
        set({ error: message(error) });
        return { started: false, reason: message(error) };
      }
    },

    async runClaudeOnce(confirmed, launcher = desktopLauncher) {
      if (getActiveWorkspace() !== 'agents') return { started: false, reason: 'Run Claude once works on Agents tickets only.' };
      const { billingRepoPath, claudeTimeoutMinutes } = useSettingsStore.getState();
      const bump = () => set((s) => ({ version: s.version + 1 }));
      try {
        const result = await startClaudeRun(
          await getRepositories(),
          launcher,
          { ...confirmed, configured: billingRepoPath, timeoutSecs: claudeTimeoutMinutes * 60 },
          bump,
        );
        if (!result.started) set({ error: result.reason });
        return result;
      } catch (error) {
        set({ error: message(error) });
        return { started: false, reason: message(error) };
      }
    },

    async startDryRun(taskId, scenario) {
      const bump = () => set((s) => ({ version: s.version + 1 }));
      try {
        const result = await runDryRun(await getRepositories(), taskId, scenario, { onStep: bump });
        if (!result.started) set({ error: result.reason });
        return result;
      } catch (error) {
        set({ error: message(error) });
        return { started: false, reason: message(error) };
      }
    },

    async moveManyToWorkspace(taskIds, workspace) {
      if (workspace === getActiveWorkspace() || taskIds.length === 0) return { moved: 0, failed: 0 };
      let moved = 0;
      let failed = 0;
      await mutate(async () => {
        const [from, to] = await Promise.all([getRepositories(), getRepositoriesFor(workspace)]);
        for (const id of taskIds) {
          try {
            await moveTaskBetween(from, to, id);
            moved += 1;
          } catch (error) {
            console.error('Could not move task', id, error);
            failed += 1;
          }
        }
      });
      if (failed > 0) set({ error: `${failed} ${failed === 1 ? 'task' : 'tasks'} could not be moved; ${moved} moved.` });
      if (taskIds.includes(get().selectedTaskId ?? '')) set({ selectedTaskId: null });
      return { moved, failed };
    },

    async toggleComplete(task) {
      const completing = task.status === 'pending';
      const patch: TaskPatch = completing
        ? { status: 'completed', completedAt: new Date().toISOString() }
        : { status: 'pending', completedAt: null };
      // Completing a task with a running timer banks the time first.
      if (completing && task.timerStartedAt) {
        patch.actualMinutes = task.actualMinutes + timerMinutes(task.timerStartedAt);
        patch.timerStartedAt = null;
      }
      await get().updateTask(task.id, patch, task);
    },

    async removeTask(id) {
      await mutate(async () => {
        const { tasks } = await getRepositories();
        await tasks.remove(id);
      });
      if (get().selectedTaskId === id) set({ selectedTaskId: null });
    },

    async duplicateTask(task) {
      const copy = await mutate(async () => {
        const { tasks } = await getRepositories();
        return tasks.create({ ...draftFromTask(task), title: `${task.title} (copy)`, actualMinutes: 0 });
      });
      if (copy) set({ selectedTaskId: copy.id });
    },

    async moveTask(task, date) {
      await get().updateTask(task.id, { taskDate: date });
      if (date !== get().selectedDate && get().selectedTaskId === task.id) set({ selectedTaskId: null });
    },

    async placeTask(id, taskDate, weekStart, sortOrder) {
      return get().updateTask(id, { taskDate, weekStart, sortOrder });
    },

    async addWeeklyTasks(items, weekStart) {
      const drafts = items.map((item) =>
        normalizeDraft({
          ...emptyDraft(null, 0),
          weekStart,
          title: item.title,
          estimatedMinutes: item.estimatedMinutes,
          priority: item.priority,
        }),
      );
      // Check everything first so a bad line does not leave a half-finished import.
      for (const draft of drafts) {
        const problems = validateDraft(draft);
        if (problems.length > 0) {
          set({ error: `"${draft.title}": ${problems.join(' ')}` });
          return 0;
        }
      }
      let added = 0;
      const done = await mutate(async () => {
        const { tasks } = await getRepositories();
        const base = Date.now();
        for (const [index, draft] of drafts.entries()) {
          await tasks.create(draft, base + index);
          added += 1;
        }
        return true;
      });
      // Stopped part-way (a dropped connection): show what did get in, so it is not imported twice.
      if (!done && added > 0) {
        const problem = get().error;
        await get().refresh();
        set((s) => ({ version: s.version + 1, error: `${added} of ${drafts.length} tasks were added. ${problem}` }));
      }
      return added;
    },

    async ensureRange(from, to) {
      try {
        const created = await ensureOccurrences(await getRepositories(), from, to);
        if (created > 0) {
          await get().refresh();
          set((s) => ({ version: s.version + 1 }));
        }
      } catch (error) {
        set({ error: message(error) });
      }
    },

    async addRepeatingTask(draft, rule, images = []) {
      const clean = normalizeDraft(draft);
      const problems = [...validateDraft(clean), ...validateRule(rule)];
      if (!clean.taskDate) problems.push('Pick a date for the first occurrence.');
      if (problems.length > 0) {
        set({ error: problems.join(' ') });
        return null;
      }
      const startDate = clean.taskDate as DateKey;
      let imageProblem: string | null = null;
      const added = await mutate(async () => {
        const repos = await getRepositories();
        const series = await repos.series.create(seriesDraft(templateFromDraft(clean), rule, startDate));
        const undo = (error: unknown): never => {
          // Trying again would otherwise leave two series. Best effort: the connection may be gone.
          void repos.series.remove(series.id).catch(() => {});
          throw error;
        };
        // The first occurrence that falls on a working day (or is moved to one).
        const calendar = currentWorkCalendar();
        let first: DateKey | null = null;
        let target: DateKey | null = null;
        for (const date of occurrencesBetween(series, startDate, shiftDateKey(startDate, 400))) {
          target = plannedDate(series.kind, date, calendar);
          if (target) {
            first = date;
            break;
          }
        }
        if (!first || !target) return undo(new Error('This repeat rule never lands on a working day.'));
        const task = await repos.tasks
          .createOccurrence({ ...clean, taskDate: target, weekStart: weekStartOf(target) }, series.id, first)
          .catch(undo);
        if (!task) throw new Error('The first occurrence already exists.');
        imageProblem = await attachImages(repos, task, images);
        return task;
      });
      if (imageProblem) set({ error: imageProblem });
      return added;
    },

    async saveTask(task, draft, scope) {
      const clean = normalizeDraft(draft);
      const problems = validateDraft(clean);
      if (problems.length > 0) {
        set({ error: problems.join(' ') });
        return false;
      }
      if (scope === 'one' || !task.seriesId) return get().updateTask(task.id, clean, task);
      const seriesId = task.seriesId;
      const changed = changedTemplateFields(draftFromTask(task), clean);
      const result = await mutate(async () => {
        const repos = await getRepositories();
        await mergeOnMove(repos, task, clean.taskDate, false);
        await repos.tasks.update(task.id, withWeekStart(clean), task);
        if (Object.keys(changed).length === 0) return true;
        await repos.series.update(seriesId, changed);
        const from = task.occurrenceDate ?? task.taskDate ?? todayKey();
        for (const other of await repos.tasks.listSeriesOccurrences(seriesId, from)) {
          // Finished occurrences are history; only copy to ones still to do.
          if (other.id === task.id || other.status !== 'pending') continue;
          await repos.tasks.update(other.id, changed);
        }
        return true;
      });
      return result !== null;
    },

    async setRepeat(task, rule) {
      const problems = validateRule(rule);
      const from = task.occurrenceDate ?? task.taskDate;
      if (!from) problems.push('Give the task a date before making it repeat.');
      if (problems.length > 0) {
        set({ error: problems.join(' ') });
        return false;
      }
      const startDate = from as DateKey;
      const result = await mutate(async () => {
        const repos = await getRepositories();
        if (task.seriesId) {
          // Split: the old series ends the day before, a new one starts here.
          const old = await repos.series.get(task.seriesId);
          if (old) {
            const endDate = shiftDateKey(startDate, -1);
            if (endDate < old.startDate) await repos.series.remove(old.id);
            else await repos.series.update(old.id, { endDate });
            for (const later of await repos.tasks.listSeriesOccurrences(old.id, shiftDateKey(startDate, 1))) {
              if (later.status === 'pending') await repos.tasks.remove(later.id);
            }
          }
        }
        const source = templateOfTask(task);
        const series = await repos.series.create(seriesDraft(source, normalizeRule(rule), startDate));
        await repos.tasks.update(task.id, { seriesId: series.id, occurrenceDate: startDate });
        return true;
      });
      return result !== null;
    },

    async stopRepeating(task) {
      if (!task.seriesId) return true;
      const seriesId = task.seriesId;
      const endDate = task.occurrenceDate ?? task.taskDate ?? todayKey();
      const result = await mutate(async () => {
        const repos = await getRepositories();
        await repos.series.update(seriesId, { endDate });
        for (const later of await repos.tasks.listSeriesOccurrences(seriesId, shiftDateKey(endDate, 1))) {
          if (later.status === 'pending') await repos.tasks.remove(later.id);
        }
        return true;
      });
      return result !== null;
    },

    async removeWithScope(task, scope) {
      if (scope === 'one' || !task.seriesId) {
        await get().removeTask(task.id);
        return;
      }
      const seriesId = task.seriesId;
      const from = task.occurrenceDate ?? task.taskDate ?? todayKey();
      await mutate(async () => {
        const repos = await getRepositories();
        const series = await repos.series.get(seriesId);
        const endDate = shiftDateKey(from, -1);
        if (series && endDate < series.startDate) await repos.series.remove(seriesId);
        else if (series) await repos.series.update(seriesId, { endDate });
        await repos.tasks.remove(task.id);
        for (const later of await repos.tasks.listSeriesOccurrences(seriesId, from)) {
          if (later.status === 'pending') await repos.tasks.remove(later.id);
        }
      });
      if (get().selectedTaskId === task.id) set({ selectedTaskId: null });
    },

    async startTimer(task) {
      await mutate(async () => {
        const { tasks } = await getRepositories();
        // Only one timer runs at a time: stop any other and bank its minutes.
        for (const running of await tasks.listRunningTimers()) {
          if (running.id === task.id || !running.timerStartedAt) continue;
          await tasks.update(running.id, {
            actualMinutes: running.actualMinutes + timerMinutes(running.timerStartedAt),
            timerStartedAt: null,
          });
        }
        await tasks.update(task.id, { timerStartedAt: new Date().toISOString() });
      });
    },

    async stopTimer(task) {
      if (!task.timerStartedAt) return;
      await get().updateTask(
        task.id,
        { actualMinutes: task.actualMinutes + timerMinutes(task.timerStartedAt), timerStartedAt: null },
        task,
      );
    },
  };
});

/** The template for a new series made from an existing task (its current fields). */
function templateOfTask(task: Task) {
  return templateFromDraft(draftFromTask(task));
}

export const tomorrowOf = (date: DateKey) => shiftDateKey(date, 1);
