// Compares copies of the two Macs' Nudge data (and, if given, what the cloud already holds) and says
// what an import would do. Pure: it gets rows and returns a plan. It has no way to write anywhere.
//
// Rules:
// - A row is identified by its space and id, on every Mac and in the cloud. Ids never change.
// - Same row, same content everywhere: imported once, or skipped if the cloud has it.
// - Same row, different content: a conflict. Every version is listed; none is chosen.
// - A row the cloud would refuse is a problem, listed with the reason; nothing is altered to fit.
// Only when `ready` is true could an import run without a person deciding something first.

export const SPACES = { 'daybook.db': 'office', 'personal.db': 'personal', 'agents.db': 'agents' };

/** Local table -> cloud table, its key, and every column with its cloud name. Order: parents first. */
export const TABLES = {
  task_series: { cloud: 'nudge_series', key: 'id', columns: ['id', 'title', 'description', 'notes', 'start_time', 'estimated_minutes', 'priority', 'category', 'kind', 'interval_days', 'weekdays', 'start_date', 'end_date', 'created_at', 'updated_at', 'deleted_at'] },
  tasks: { cloud: 'nudge_tasks', key: 'id', columns: ['id', 'title', 'description', 'notes', 'task_date', 'week_start', 'start_time', 'estimated_minutes', 'actual_minutes', 'priority', 'category', 'status', 'completed_at', 'sort_order', 'timer_started_at', 'series_id', 'occurrence_date', 'source', 'agent_name', 'created_at', 'updated_at', 'deleted_at'] },
  task_attachments: { cloud: 'nudge_attachments', key: 'id', columns: ['id', 'task_id', 'file_name', 'stored_path', 'created_at', 'deleted_at'] },
  task_comments: { cloud: 'nudge_comments', key: 'id', columns: ['id', 'task_id', 'author_kind', 'author_name', 'body', 'request_id', 'run_id', 'created_at', 'deleted_at'] },
  agent_runs: { cloud: 'nudge_runs', key: 'id', columns: ['id', 'task_id', 'kind', 'status', 'started_at', 'finished_at'] },
  daily_notes: { cloud: 'nudge_notes', key: 'note_date', columns: ['note_date', 'note', 'updated_at'] },
  reminder_types: { cloud: 'nudge_reminder_types', key: 'id', columns: ['id', 'name', 'created_at', 'updated_at', 'deleted_at'] },
  reminders: { cloud: 'nudge_reminders', key: 'id', columns: ['id', 'title', 'type', 'notes', 'next_due_date', 'due_time', 'repeat_kind', 'repeat_interval', 'until_replied', 'status', 'last_sent_at', 'snoozed_until', 'created_at', 'updated_at', 'deleted_at'] },
  leaves: { cloud: 'nudge_leaves', key: 'id', columns: ['id', 'start_date', 'end_date', 'kind', 'note', 'created_at', 'updated_at', 'deleted_at'] },
  settings: { cloud: 'nudge_settings', key: 'key', columns: ['key', 'value', 'updated_at'] },
  bridge_requests: { cloud: 'nudge_bridge_requests', key: 'request_id', columns: ['request_id', 'kind', 'payload', 'task_id', 'created_at'] },
};

/** Settings that belong to the person in the cloud (nudge_user_settings), not to a space. */
export const PERSONAL_SETTINGS = new Set(['theme', 'displayName', 'timeFormat', 'dateOrder', 'weekStartsOn']);
/** Settings that name something on one Mac and mean nothing elsewhere. */
const MAC_SETTINGS = new Set(['billingRepoPath', 'claudeTimeoutMinutes']);
/** The largest image the cloud takes, as a data URL (see the check on nudge_attachment_files). */
const MAX_DATA_URL = 7_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^\d{2}:\d{2}$/;
const TIMESTAMPS = new Set(['created_at', 'updated_at', 'deleted_at', 'completed_at', 'timer_started_at', 'last_sent_at', 'started_at', 'finished_at']);
const DATES = new Set(['task_date', 'week_start', 'occurrence_date', 'start_date', 'end_date', 'note_date', 'next_due_date']);
const NUMBERS = new Set(['estimated_minutes', 'actual_minutes', 'interval_days', 'repeat_interval', 'sort_order']);
const UUIDS = new Set(['id', 'task_id', 'series_id', 'run_id']);
const REQUIRED = { title: 1, name: 1, week_start: 1, start_date: 1, next_due_date: 1, note_date: 1, created_at: 1, task_id: 1, id: 1 };
const ALLOWED = { priority: ['low', 'medium', 'high', 'urgent'], source: ['manual', 'agent'], author_kind: ['agent', 'user'] };

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The same value written two ways (a timestamp's format, 0 and false, an id's case) is not a difference. */
export function normal(column, value) {
  if (value === undefined || value === null) return null;
  if (TIMESTAMPS.has(column)) { const t = Date.parse(value); return Number.isNaN(t) ? String(value) : t; }
  if (column === 'until_replied') return Boolean(Number(value));
  if (NUMBERS.has(column)) return Number(value);
  if (UUIDS.has(column)) return String(value).toLowerCase();
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

/** Columns that decide whether two copies are the same: `updated_at` and local file paths do not. */
const compared = (table) => TABLES[table].columns.filter((c) => c !== 'updated_at' && c !== 'stored_path');

/** Why the cloud would refuse this row; empty when it would take it. */
export function rowProblems(table, row) {
  const problems = [];
  for (const [column, value] of Object.entries(row)) {
    if (value === null || value === undefined) continue;
    if (UUIDS.has(column) && !UUID.test(value)) problems.push(`${column} is not a UUID: ${value}`);
    if (TIMESTAMPS.has(column) && Number.isNaN(Date.parse(value))) problems.push(`${column} is not a time: ${value}`);
    if (DATES.has(column) && !isDate(value)) problems.push(`${column} is not a date: ${value}`);
    if ((column === 'start_time' || column === 'due_time') && !TIME.test(value)) problems.push(`${column} is not HH:mm: ${value}`);
    if (NUMBERS.has(column) && !Number.isFinite(Number(value))) problems.push(`${column} is not a number: ${value}`);
    if (ALLOWED[column] && !ALLOWED[column].includes(value)) problems.push(`${column} has an unknown value: ${value}`);
    if (['estimated_minutes', 'actual_minutes', 'interval_days', 'repeat_interval'].includes(column) && !Number.isInteger(Number(value))) problems.push(`${column} is not a whole number: ${value}`);
  }
  for (const column of TABLES[table].columns) {
    if (REQUIRED[column] && (row[column] === null || row[column] === undefined || String(row[column]).trim() === '')) problems.push(`${column} is empty`);
  }
  if (table === 'tasks' && !['pending', 'completed'].includes(row.status)) problems.push(`status has an unknown value: ${row.status}`);
  return problems;
}

/**
 * `sources`: [{ name, spaces: { office: { tasks: [...], ... } }, files: { [stored_path]: { size, sha256, mime } | null } }].
 * `cloud`: the same shape of `spaces` (cloud rows under the local table names), or null if not given.
 */
export function planMigration(sources, cloud = null) {
  const plan = { ready: false, cloudCompared: cloud !== null, counts: {}, imports: [], conflicts: [], problems: [], notes: [], personalSettings: [], macSettings: [] };
  const seenIn = new Map();
  const add = (list, entry) => list.push(entry);
  const label = (row) => row.title ?? row.name ?? row.file_name ?? row.note_date ?? row.key ?? row.body?.slice(0, 40) ?? '';

  for (const space of Object.values(SPACES)) {
    for (const [table, { key }] of Object.entries(TABLES)) {
      const rows = new Map();
      const take = (from, list) => {
        for (const row of list ?? []) {
          const k = UUIDS.has(key) ? String(row[key]).toLowerCase() : String(row[key]);
          if (!rows.has(k)) rows.set(k, []);
          rows.get(k).push({ from, row });
        }
      };
      for (const source of sources) take(source.name, source.spaces[space]?.[table]);
      if (cloud) take('cloud', cloud[space]?.[table]);

      const count = { rows: rows.size, import: 0, alreadyInCloud: 0, identicalOnBoth: 0, conflicts: 0, problems: 0 };
      plan.counts[`${space}/${table}`] = count;
      for (const [k, copies] of rows) {
        const where = { space, table, id: k, title: label(copies[0].row) };
        const mine = copies.filter((c) => c.from !== 'cloud');
        if (mine.length === 0) continue;
        if (table === 'settings' && MAC_SETTINGS.has(k)) { for (const c of mine) add(plan.macSettings, { ...where, from: c.from, value: c.row.value }); continue; }
        if (table === 'settings' && PERSONAL_SETTINGS.has(k)) {
          // Only Office's copy is used by the Mac app.
          if (space !== 'office') continue;
          const values = mine.map((c) => ({ from: c.from, value: c.row.value }));
          add(plan.personalSettings, { key: k, values, differ: new Set(values.map((v) => v.value)).size > 1 });
          continue;
        }

        const columns = table === 'settings' ? ['value'] : compared(table).filter((c) => copies.every(({ from, row }) => from !== 'cloud' || c in row));
        const differing = columns.filter((c) => new Set(copies.map(({ row }) => JSON.stringify(normal(c, row[c])))).size > 1);
        if (differing.length > 0) {
          count.conflicts += 1;
          const deleted = copies.filter((c) => c.row.deleted_at).map((c) => c.from);
          add(plan.conflicts, {
            ...where,
            kind: deleted.length > 0 && deleted.length < copies.length ? `deleted on ${deleted.join(' and ')}, kept elsewhere` : 'different content',
            columns: differing,
            versions: copies.map(({ from, row }) => ({ from, updatedAt: row.updated_at ?? null, values: Object.fromEntries(differing.map((c) => [c, row[c] ?? null])) })),
          });
          continue;
        }
        const problems = rowProblems(table, mine[0].row);
        if (problems.length > 0) { count.problems += 1; add(plan.problems, { ...where, from: mine.map((c) => c.from), problems }); continue; }
        if (mine.length > 1) count.identicalOnBoth += 1;
        if (copies.length > mine.length) { count.alreadyInCloud += 1; continue; }
        count.import += 1;
        // The newest `updated_at` of identical copies; the content is the same.
        const newest = mine.reduce((a, b) => ((Date.parse(b.row.updated_at) || 0) > (Date.parse(a.row.updated_at) || 0) ? b : a));
        add(plan.imports, { ...where, from: newest.from, row: newest.row });
      }
    }
  }

  // ---- links between rows ----------------------------------------------------------------------
  const all = (space, table) => [...sources.flatMap((s) => (s.spaces[space]?.[table] ?? []).map((row) => ({ from: s.name, row }))), ...(cloud?.[space]?.[table] ?? []).map((row) => ({ from: 'cloud', row }))];
  const ids = (space, table) => new Set(all(space, table).map(({ row }) => String(row.id).toLowerCase()));
  for (const space of Object.values(SPACES)) {
    const [tasks, series] = [ids(space, 'tasks'), ids(space, 'task_series')];
    for (const entry of plan.imports.filter((e) => e.space === space)) {
      const { row, table } = entry;
      if (table === 'tasks' && row.series_id && !series.has(row.series_id.toLowerCase())) add(plan.problems, { ...entry, row: undefined, from: [entry.from], problems: [`its repeat rule ${row.series_id} is missing`] });
      if (['task_attachments', 'task_comments', 'agent_runs'].includes(table) && !tasks.has(String(row.task_id).toLowerCase())) add(plan.problems, { ...entry, row: undefined, from: [entry.from], problems: [`its task ${row.task_id} is missing`] });
    }

    /** Different rows that the cloud's unique rules allow only one of. */
    const unique = (table, what, keyOf) => {
      const groups = new Map();
      for (const { from, row } of all(space, table)) {
        const k = keyOf(row);
        if (!k) continue;
        if (!groups.has(k)) groups.set(k, new Map());
        const group = groups.get(k);
        if (!group.has(row.id)) group.set(row.id, []);
        group.get(row.id).push({ from, row });
      }
      for (const [k, group] of groups) {
        if (group.size < 2) continue;
        add(plan.conflicts, { space, table, id: [...group.keys()].join(' / '), title: label([...group.values()][0][0].row), kind: what, columns: [], key: k,
          versions: [...group.values()].flat().map(({ from, row }) => ({ from, updatedAt: row.updated_at ?? null, values: { id: row.id, title: label(row), status: row.status ?? null, deleted_at: row.deleted_at ?? null } })) });
      }
    };
    unique('tasks', 'two copies of one repeating task on the same date', (r) => r.series_id && r.occurrence_date && `${r.series_id}|${r.occurrence_date}`.toLowerCase());
    unique('task_comments', 'two comments from the same request', (r) => r.request_id);
    unique('agent_runs', 'two runs marked as running for one task', (r) => r.status === 'running' && r.task_id);

    // Not refused by the cloud, but worth a look.
    const plainKey = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const alike = (table, keyOf, what) => {
      const groups = new Map();
      for (const { from, row } of all(space, table)) {
        if (row.deleted_at) continue;
        const k = keyOf(row);
        if (!groups.has(k)) groups.set(k, new Map());
        groups.get(k).set(String(row.id).toLowerCase(), { from, id: row.id });
      }
      for (const group of groups.values()) {
        const found = [...group.values()];
        if (new Set(found.map((f) => f.from)).size > 1 && found.length > 1) add(plan.notes, { space, table, what, title: label(all(space, table).find(({ row }) => row.id === found[0].id).row), rows: found });
      }
    };
    alike('tasks', (r) => `${plainKey(r.title)}|${r.task_date}`, 'same title and date, different ids: possibly the same task entered on both Macs. Both are kept.');
    alike('reminders', (r) => plainKey(r.title), 'same title, different ids: possibly the same reminder. Both are kept.');
    alike('reminder_types', (r) => plainKey(r.name), 'same type name, different ids: it would be listed twice.');
    alike('task_series', (r) => `${plainKey(r.title)}|${r.kind}`, 'same repeating task set up on both Macs: it would appear twice on each date. Both are kept.');
  }

  // ---- one id in two spaces ----------------------------------------------------------------------
  for (const space of Object.values(SPACES)) {
    for (const { from, row } of all(space, 'tasks')) {
      if (row.deleted_at) continue;
      const k = String(row.id).toLowerCase();
      if (!seenIn.has(k)) seenIn.set(k, []);
      seenIn.get(k).push({ from, space, row });
    }
  }
  for (const [k, places] of seenIn) {
    if (new Set(places.map((p) => p.space)).size < 2) continue;
    add(plan.conflicts, { space: [...new Set(places.map((p) => p.space))].join(' and '), table: 'tasks', id: k, title: label(places[0].row), kind: 'in different spaces: moved on one Mac only', columns: [],
      versions: places.map((p) => ({ from: p.from, updatedAt: p.row.updated_at, values: { space: p.space, title: p.row.title, status: p.row.status } })) });
  }

  // ---- images --------------------------------------------------------------------------------------
  for (const space of Object.values(SPACES)) {
    const versions = new Map();
    for (const source of sources) {
      for (const row of source.spaces[space]?.task_attachments ?? []) {
        if (row.deleted_at) continue;
        const file = source.files[row.stored_path];
        const problems = [];
        if (!file) problems.push(`the image file is missing: ${row.stored_path}`);
        else {
          const size = `data:${file.mime};base64,`.length + 4 * Math.ceil(file.size / 3);
          if (!file.mime?.startsWith('image/')) problems.push('not an image type the cloud takes');
          if (size > MAX_DATA_URL) problems.push(`too large for the cloud: ${(file.size / 1e6).toFixed(1)} MB, the limit is about 5 MB`);
          if (!versions.has(row.id)) versions.set(row.id, []);
          versions.get(row.id).push({ from: source.name, row, file });
        }
        if (problems.length > 0) add(plan.problems, { space, table: 'task_attachments', id: row.id, title: row.file_name, from: [source.name], problems });
      }
    }
    for (const row of cloud?.[space]?.task_attachments ?? []) {
      if (!row.deleted_at && versions.has(row.id)) versions.get(row.id).push({ from: 'cloud', row, file: { size: null, sha256: row.image_sha256 ?? null } });
    }
    for (const [k, copies] of versions) {
      if (new Set(copies.map((c) => c.file.sha256)).size > 1) {
        add(plan.conflicts, { space, table: 'task_attachments', id: k, title: copies[0].row.file_name, kind: 'different image contents', columns: ['image'], versions: copies.map((c) => ({ from: c.from, updatedAt: null, values: { size: c.file.size, sha256: c.file.sha256 } })) });
      }
    }
  }

  // An import may contain nothing that waits for a decision, nor anything hanging on such a row.
  const blocked = new Set([...plan.conflicts, ...plan.problems].flatMap((e) => String(e.id).split(' / ').map((k) => `${e.table}/${k.toLowerCase()}`)));
  for (const entry of plan.imports) {
    const on = [`${entry.table}/${entry.id}`, entry.row.task_id && `tasks/${entry.row.task_id.toLowerCase()}`, entry.table === 'tasks' && entry.row.series_id && `task_series/${entry.row.series_id.toLowerCase()}`];
    if (on.some((k) => k && blocked.has(k))) entry.waiting = true;
  }
  plan.waiting = plan.imports.filter((e) => e.waiting).length;
  plan.ready = plan.cloudCompared && plan.conflicts.length === 0 && plan.problems.length === 0 && !plan.personalSettings.some((s) => s.differ);
  return plan;
}
