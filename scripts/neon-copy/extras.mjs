// ============================================================
// The database changes that were written for Supabase but never run
// there, applied to Neon instead:
//   supabase-project-team-access-migration.sql   (creators pick a project's teams)
//   supabase-asana-comment-authors-migration.sql (Asana comments keep their authors)
//   supabase-custom-fields-migration.sql         (custom fields)
//   supabase-task-order-migration.sql            (your own task order)
//   supabase-section-order-migration.sql         (your own section order and project tabs)
//
// The Asana one is adjusted for Neon: imported_by links to Neon Auth's users
// (neon_auth."user"), and its "filled in with you" default is added after
// the column, since adding them together would run auth.uid() for every
// existing comment, which a script can't do on Neon.
//
//   node extras.mjs           apply, check, then undo (a trial run)
//   node extras.mjs --apply   apply for real (after copy.mjs, rules.mjs, link-users.mjs)
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const APPLY = process.argv.includes('--apply');

const asanaFrom = `alter table public.task_comments add column if not exists imported_by uuid
  references auth.users(id) on delete set null default auth.uid();`;
const asanaTo = `alter table public.task_comments add column if not exists imported_by uuid;
do $x$ begin
  if not exists (select 1 from pg_constraint where conname = 'task_comments_imported_by_fkey') then
    alter table public.task_comments add constraint task_comments_imported_by_fkey
      foreign key (imported_by) references neon_auth."user"(id) on delete set null not valid;
  end if;
end $x$;
alter table public.task_comments alter column imported_by set default auth.uid();`;

const asana = read('supabase-asana-comment-authors-migration.sql').replace(/\r\n/g, '\n');
if (!asana.includes(asanaFrom)) throw new Error('the Asana change has changed; check extras.mjs');
const steps = [
  ['Project team access', read('supabase-project-team-access-migration.sql')],
  ['Asana comment authors', asana.replace(asanaFrom, asanaTo)],
  ['Custom fields', read('supabase-custom-fields-migration.sql')],
  ['Task order', read('supabase-task-order-migration.sql')],
  ['Section order and project tabs', read('supabase-section-order-migration.sql')],
];

const c = await db('dst');
try {
  await c.query('begin');
  for (const [name, sql] of steps) { await c.query(sql); console.log(`  ✓ ${name}`); }
  const has = async (t, col) => (await c.query('select 1 from information_schema.columns where table_schema = $1 and table_name = $2 and column_name = $3', ['public', t, col])).rowCount === 1;
  const missing = [];
  for (const [t, col] of [['task_comments', 'imported_by'], ['projects', 'custom_fields'], ['tasks', 'custom'], ['user_preferences', 'task_order'], ['user_preferences', 'section_order'], ['user_preferences', 'project_tabs']]) if (!(await has(t, col))) missing.push(`${t}.${col}`);
  if (missing.length) throw new Error(`missing after applying: ${missing.join(', ')}`);
  if (APPLY) { await c.query('commit'); console.log('Applied the three changes to Neon.'); }
  else { await c.query('rollback'); console.log('Trial run: all three apply cleanly. Undone; run with --apply for real.'); }
} catch (e) {
  await c.query('rollback');
  console.error(`Stopped, nothing changed: ${e.message}`);
  process.exitCode = 1;
} finally { await c.end(); }
