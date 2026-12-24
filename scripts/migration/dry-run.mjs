#!/usr/bin/env node
// Dry run of moving two Macs' Nudge data to the cloud. Reads copies, writes one report, nothing else.
//
//   node scripts/migration/dry-run.mjs --mac work=/path/to/copy1 --mac home=/path/to/copy2 [--cloud export.json] --out report-folder
//
// Each copy is a copy of the whole data folder, made while Nudge was not running (docs/MAC_CLOUD.md).
// The live data folder is refused. There is no option to import: that would be a separate, approved step.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { planMigration, SPACES, TABLES } from './plan.mjs';

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', bmp: 'image/bmp' };

/** Throws for anything that is, or lies in, an installed Nudge's own data folder (also through a link). */
export function refuseLive(folder) {
  const real = realpathSync(folder).toLowerCase();
  const support = join(homedir(), 'Library', 'Application Support').toLowerCase();
  if (real === support || real.startsWith(support + sep) || /[\\/]com\.daybook\.app$/.test(real)) {
    throw new Error(`${folder} is Nudge's own data folder. Make a copy elsewhere, with another folder name, and give that.`);
  }
}

/** Reads one copied data folder. Read-only, and refuses a copy that is not complete by itself. */
export function readCopy(name, folder) {
  refuseLive(folder);
  const source = { name, spaces: {}, files: {} };
  for (const [file, space] of Object.entries(SPACES)) {
    const path = join(folder, file);
    if (!existsSync(path)) throw new Error(`${name}: ${file} is missing from ${folder}.`);
    if (existsSync(`${path}-wal`) && statSync(`${path}-wal`).size > 0) throw new Error(`${name}: ${file} was copied while Nudge was running (${file}-wal is not empty). Quit Nudge and copy the folder again.`);
    const db = new DatabaseSync(pathToFileURL(resolve(path)).href + '?immutable=1', { readOnly: true });
    try {
      const [{ integrity_check: state }] = db.prepare('pragma integrity_check').all();
      if (state !== 'ok') throw new Error(`${name}: ${file} is damaged: ${state}`);
      source.spaces[space] = {};
      const present = new Set(db.prepare("select name from sqlite_master where type = 'table'").all().map((r) => r.name));
      for (const [table, { columns }] of Object.entries(TABLES)) {
        if (!present.has(table)) throw new Error(`${name}: ${file} has no ${table} table. Open this Mac's Nudge once in its current version, quit it, and copy again.`);
        const rows = db.prepare(`select * from ${table}`).all().map((r) => ({ ...r }));
        // A column this planner does not know would be lost without anyone noticing.
        const found = db.prepare(`pragma table_info(${table})`).all().map((c) => c.name);
        const unknown = found.filter((c) => !columns.includes(c));
        const missing = columns.filter((c) => !found.includes(c));
        if (unknown.length || missing.length) throw new Error(`${name}: ${file} ${table} does not match this version (unknown: ${unknown.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}).`);
        source.spaces[space][table] = rows;
      }
      for (const { stored_path: stored } of source.spaces[space].task_attachments) {
        const image = join(folder, ...stored.split('/'));
        const inside = resolve(image).startsWith(resolve(folder) + sep);
        source.files[stored] = inside && existsSync(image)
          ? { size: statSync(image).size, sha256: createHash('sha256').update(readFileSync(image)).digest('hex'), mime: MIME[extname(image).slice(1).toLowerCase()] ?? null }
          : null;
      }
    } finally {
      db.close();
    }
  }
  return source;
}

export function report(plan, names) {
  const lines = ['# Migration dry run', '', `Compared: ${names.join(', ')}${plan.cloudCompared ? ' and the cloud export' : ''}. Nothing was imported or changed.`, '',
    plan.ready ? '**Ready:** no conflicts and no problems.' : `**Not ready:** ${plan.conflicts.length} conflicts, ${plan.problems.length} problems${plan.personalSettings.some((s) => s.differ) ? ', personal settings that differ' : ''}${plan.cloudCompared ? '' : ', and the cloud was not compared'}.`,
    '', `${plan.imports.length} rows would be imported, ${plan.waiting} of them only after a decision below.`,
    '', '## Rows', '', '| Space and table | Rows | To import | Same on both Macs | Already in the cloud | Conflicts | Problems |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (const [name, c] of Object.entries(plan.counts)) if (c.rows) lines.push(`| ${name} | ${c.rows} | ${c.import} | ${c.identicalOnBoth} | ${c.alreadyInCloud} | ${c.conflicts} | ${c.problems} |`);
  const cell = (v) => JSON.stringify(v).slice(0, 160);
  if (plan.conflicts.length) {
    lines.push('', '## Conflicts: choose a version for each', '');
    for (const c of plan.conflicts) {
      lines.push(`- **${c.title || c.id}** (${c.space}, ${c.table}, \`${c.id}\`): ${c.kind}${c.columns.length ? `: ${c.columns.join(', ')}` : ''}`);
      for (const v of c.versions) lines.push(`  - ${v.from}${v.updatedAt ? `, changed ${v.updatedAt}` : ''}: ${cell(v.values)}`);
    }
  }
  if (plan.problems.length) lines.push('', '## Problems: the cloud would refuse these', '', ...plan.problems.map((p) => `- **${p.title || p.id}** (${p.space}, ${p.table}, \`${p.id}\`, ${p.from.join(' and ')}): ${p.problems.join('; ')}`));
  if (plan.notes.length) lines.push('', '## Possible duplicates: kept as they are', '', ...plan.notes.map((n) => `- **${n.title}** (${n.space}, ${n.table}): ${n.what} ${n.rows.map((r) => `${r.from} \`${r.id}\``).join(', ')}`));
  if (plan.personalSettings.length) lines.push('', '## Personal settings: one value per account in the cloud', '', ...plan.personalSettings.map((s) => `- ${s.key}: ${s.values.map((v) => `${v.from} = ${cell(v.value)}`).join(', ')}${s.differ ? ' (**differ, choose one**)' : ''}`));
  if (plan.macSettings.length) lines.push('', '## Stay on the Mac', '', ...plan.macSettings.map((s) => `- ${s.id} (${s.from}): names something on that Mac only`));
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { mac: { type: 'string', multiple: true }, cloud: { type: 'string' }, out: { type: 'string' } } });
    if (!values.mac?.length || !values.out) throw new Error('Use: dry-run.mjs --mac NAME=FOLDER [--mac NAME=FOLDER] [--cloud export.json] --out FOLDER');
    const sources = values.mac.map((entry) => {
      const at = entry.indexOf('=');
      if (at < 1) throw new Error(`Name each Mac: --mac work=${entry}`);
      return readCopy(entry.slice(0, at), entry.slice(at + 1));
    });
    if (new Set(sources.map((s) => s.name)).size !== sources.length || sources.some((s) => s.name === 'cloud')) throw new Error('Give each Mac its own name (not "cloud").');
    const plan = planMigration(sources, values.cloud ? JSON.parse(readFileSync(values.cloud, 'utf8')) : null);
    if (existsSync(values.out)) throw new Error(`${values.out} already exists. Choose a new folder, so no earlier report is replaced.`);
    mkdirSync(values.out, { recursive: true, mode: 0o700 });
    writeFileSync(join(values.out, 'report.md'), report(plan, sources.map((s) => s.name)), { mode: 0o600 });
    writeFileSync(join(values.out, 'plan.json'), JSON.stringify(plan, null, 2), { mode: 0o600 });
    console.log(`${plan.imports.length} rows to import (${plan.waiting} waiting on a decision), ${plan.conflicts.length} conflicts, ${plan.problems.length} problems. ${plan.ready ? 'Ready.' : 'Not ready.'} See ${join(values.out, 'report.md')}. Nothing was imported.`);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}
