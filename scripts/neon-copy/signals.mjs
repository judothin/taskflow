// ============================================================
// Signals on Neon: the online dots, "typing…" and the scan notice, which
// Supabase sent over its realtime sockets. Here they are tiny rows in
// public.live_signals that the app's live poll (src/lib/neonLive.js) picks
// up every few seconds. Nothing is kept: rows older than two minutes are
// cleared as new ones come in.
//
// Who hears what is decided from the topic, by the database, not the app:
//   presence:<team id>    everyone on that team (online dots)
//   chat-typing:<chat id> that chat's members ("typing…")
//   scan-<user id>        only that person (their other open Kordelos)
//
// Also account_moves(team): for owners and admins, which of the team have
// signed in on Neon (and so had their account moved) and when they last
// signed in — the "Who's moved" list in Organization.
//
//   node signals.mjs           show the SQL; changes nothing
//   node signals.mjs --apply   apply it
// ============================================================
import { db } from './db.mjs';

const sql = `
create table if not exists public.live_signals (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  topic text not null,
  event text not null,
  payload jsonb not null default '{}',
  sender uuid,
  team_id uuid,
  chat_id uuid,
  to_user uuid
);
create index if not exists live_signals_at on public.live_signals (at);

-- Fill in who may hear it from the topic, and who sent it.
create or replace function public.live_signal_route() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  rest text;
begin
  new.sender := auth.uid();
  new.at := now();
  new.team_id := null; new.chat_id := null; new.to_user := null;
  if new.topic like 'presence:%' then
    rest := substr(new.topic, 10);
    if rest ~* '^[0-9a-f-]{36}$' then new.team_id := rest::uuid; end if;
  elsif new.topic like 'chat-typing:%' then
    rest := substr(new.topic, 13);
    if rest ~* '^[0-9a-f-]{36}$' then
      new.chat_id := rest::uuid;
      select team_id into new.team_id from public.chats where id = new.chat_id;
    end if;
  elsif new.topic like 'scan-%' then
    rest := substr(new.topic, 6);
    if rest ~* '^[0-9a-f-]{36}$' then new.to_user := rest::uuid; end if;
  end if;
  if new.team_id is null and new.chat_id is null and new.to_user is null then
    raise exception 'unknown signal topic';
  end if;
  if length(new.payload::text) > 4000 then raise exception 'signal too big'; end if;
  -- Now and then, clear signals nobody needs any more.
  if random() < 0.05 then delete from public.live_signals where at < now() - interval '2 minutes'; end if;
  return new;
end $f$;
revoke all on function public.live_signal_route() from public, anonymous, authenticated;
drop trigger if exists live_signal_route on public.live_signals;
create trigger live_signal_route before insert on public.live_signals
  for each row execute function public.live_signal_route();

alter table public.live_signals enable row level security;
drop policy if exists live_signals_read on public.live_signals;
create policy live_signals_read on public.live_signals for select to authenticated using (
  to_user = auth.uid()
  or (chat_id is not null and public.is_chat_member(chat_id))
  or (chat_id is null and team_id is not null and public.is_team_member(team_id))
);
drop policy if exists live_signals_send on public.live_signals;
create policy live_signals_send on public.live_signals for insert to authenticated with check (
  sender = auth.uid() and (
    to_user = auth.uid()
    or (chat_id is not null and public.is_chat_member(chat_id))
    or (chat_id is null and team_id is not null and public.is_team_member(team_id))
  )
);
revoke all on public.live_signals from public, anonymous, authenticated;
grant select, insert on public.live_signals to authenticated;

-- Who on a team has signed in on Neon yet. Owners and admins only.
create or replace function public.account_moves(p_team uuid)
returns table (user_id uuid, moved boolean, moved_at timestamptz, last_sign_in timestamptz)
language sql stable security definer set search_path = public as $f$
  select m.user_id,
         u.id is not null,
         u."createdAt",
         (select max(s."createdAt") from neon_auth.session s where s."userId" = m.user_id)
  from public.team_members m
  left join neon_auth."user" u on u.id = m.user_id
  where m.team_id = p_team and public.is_team_admin(p_team);
$f$;
revoke all on function public.account_moves(uuid) from public, anonymous;
grant execute on function public.account_moves(uuid) to authenticated;

-- Let the Data API see the new table and function.
notify pgrst, 'reload schema';
`;

if (!process.argv.includes('--apply')) { console.log(sql); console.log('Nothing changed. Run with --apply to apply it.'); process.exit(0); }
const c = await db('dst');
try {
  await c.query('begin');
  await c.query(sql);
  // Check, as a signed-in member, inside a savepoint that's undone.
  await c.query('savepoint t');
  const { rows: [m] } = await c.query("select team_id, user_id from public.team_members where role in ('owner','admin') limit 1");
  if (m) {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: m.user_id, role: 'authenticated' })]);
    await c.query('set local role authenticated');
    await c.query('insert into public.live_signals (topic, event, payload) values ($1, $2, $3)', [`presence:${m.team_id}`, 'presence', { key: 'check' }]);
    const { rows: seen } = await c.query("select team_id, sender from public.live_signals where topic = $1", [`presence:${m.team_id}`]);
    if (!seen.length || seen[0].sender !== m.user_id) throw new Error('a team member could not send and read a presence signal');
    let blocked = false;
    try {
      await c.query('savepoint u');
      await c.query("insert into public.live_signals (topic, event) values ($1, 'scanned')", [`scan-00000000-0000-0000-0000-000000000000`]);
    } catch { blocked = true; await c.query('rollback to savepoint u'); }
    if (!blocked) throw new Error("someone could send a scan notice to another person");
    const { rows: moves } = await c.query('select * from public.account_moves($1)', [m.team_id]);
    console.log(`Checked: a member can send and read team signals, can't message other people, and account_moves lists ${moves.length} people (${moves.filter(x => x.moved).length} moved).`);
  }
  await c.query('rollback to savepoint t');
  await c.query('commit');
  console.log('Signals applied on Neon.');
} catch (e) {
  await c.query('rollback');
  console.error(`Stopped, nothing changed: ${e.message}`);
  process.exitCode = 1;
} finally { await c.end(); }
