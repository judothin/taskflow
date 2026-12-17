// ============================================================
// Live updates on Neon. Neon has no Supabase Realtime, so each change to a
// watched table is noted in public.live_changes (by a trigger), and the app
// polls that one small table (src/lib/neonLive.js) and hands each change to
// the views listening for it, the way Supabase's channels did.
//
// A note holds only IDs (the row's id and *_id columns), never content:
// the app re-reads the row through the normal access rules before showing
// it. You only see notes for your own teams (or ones with no team), and
// they are cleared after 15 minutes.
//
//   node live.mjs           show the SQL; changes nothing
//   node live.mjs --apply   apply it (after copy.mjs and rules.mjs on switch day)
// ============================================================
import { db } from './db.mjs';

// The tables the app listens to (grep "postgres_changes" in src).
export const LIVE_TABLES = [
  'tasks', 'queue', 'projects', 'project_teams', 'task_comments',
  'chats', 'chat_members', 'chat_messages',
  'review_posts', 'review_reviewers', 'review_comments', 'review_events',
  'submissions', 'org_teams', 'org_team_members',
];

const sql = `
create table if not exists public.live_changes (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  tbl text not null,
  op text not null,
  team_id uuid,
  keys jsonb not null default '{}'
);
create index if not exists live_changes_at on public.live_changes (at);
alter table public.live_changes enable row level security;
drop policy if exists live_changes_read on public.live_changes;
create policy live_changes_read on public.live_changes for select to authenticated
  using (team_id is null or public.is_team_member(team_id));
revoke all on public.live_changes from public, anonymous, authenticated;
grant select on public.live_changes to authenticated;

create or replace function public.live_log() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  r jsonb;
  k jsonb;
  t uuid;
begin
  if tg_op = 'DELETE' then r := to_jsonb(old); else r := to_jsonb(new); end if;
  select coalesce(jsonb_object_agg(key, value), '{}') into k
    from jsonb_each(r) where key = 'id' or key like '%\\_id';
  if r->>'team_id' ~* '^[0-9a-f-]{36}$' then t := (r->>'team_id')::uuid; end if;
  insert into public.live_changes (tbl, op, team_id, keys) values (tg_table_name, tg_op, t, k);
  -- Now and then, clear notes nobody needs any more.
  if random() < 0.02 then delete from public.live_changes where at < now() - interval '15 minutes'; end if;
  return null;
end $f$;
revoke all on function public.live_log() from public, anonymous, authenticated;
${LIVE_TABLES.map(t => `drop trigger if exists live_log on public.${t};
create trigger live_log after insert or update or delete on public.${t} for each row execute function public.live_log();`).join('\n')}
`;

if (!process.argv.includes('--apply')) { console.log(sql); console.log('Nothing changed. Run with --apply to apply it.'); process.exit(0); }

const c = await db('dst');
try {
  await c.query('begin');
  await c.query(sql);
  // Check: a change to a watched table leaves a note (then undo the test).
  await c.query('savepoint t');
  const { rows: [p] } = await c.query('select id, team_id from public.projects limit 1');
  if (p) {
    await c.query('update public.projects set name = name where id = $1', [p.id]);
    const { rows: [n] } = await c.query("select tbl, op, team_id, keys from public.live_changes where tbl = 'projects' order by id desc limit 1");
    if (!n || n.keys.id !== p.id) throw new Error('the trigger left no note');
    console.log(`Checked: a project edit leaves a note (${n.op}, keys: ${Object.keys(n.keys).join(', ')}).`);
  }
  await c.query('rollback to savepoint t');
  await c.query('commit');
  console.log(`Live updates applied on Neon: ${LIVE_TABLES.length} tables watched.`);
} catch (e) {
  await c.query('rollback');
  console.error(`Stopped, nothing changed: ${e.message}`);
  process.exitCode = 1;
} finally { await c.end(); }
