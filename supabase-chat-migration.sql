-- ============================================================
-- TaskFlow — direct messages and group chats
-- Run in: Supabase Dashboard > SQL Editor > New Query
-- ------------------------------------------------------------
-- chats          one conversation: a DM (two people) or a group
-- chat_members   who's in it, and how far each has read
-- chat_messages  what was said: text, files, a GIF, reactions, a reply
-- Only members can see a chat. Chats are made and joined through the
-- functions at the bottom, which check everyone is on the same team.
-- Typing indicators don't touch the database (realtime broadcast).
-- Files go in the task-images bucket under chat/<chat id>/.
-- Needs is_team_member() from supabase-teams-migration.sql.
-- ============================================================

create table if not exists public.chats (
  id              uuid primary key default gen_random_uuid(),
  team_id         uuid not null references public.teams(id) on delete cascade,
  kind            text not null default 'group' check (kind in ('dm', 'group')),
  name            text,
  dm_key          text unique,          -- 'dm:<team>:<lower id>:<higher id>', so a pair has one DM
  created_by      uuid references auth.users(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index if not exists chats_team_idx on public.chats (team_id, last_message_at desc);

create table if not exists public.chat_members (
  chat_id      uuid not null references public.chats(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  team_id      uuid not null references public.teams(id) on delete cascade,
  joined_at    timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  muted        boolean not null default false,
  primary key (chat_id, user_id)
);
create index if not exists chat_members_user_idx on public.chat_members (user_id, team_id);

create table if not exists public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  chat_id     uuid not null references public.chats(id) on delete cascade,
  team_id     uuid not null references public.teams(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete set null default auth.uid(),
  body        text not null default '',
  attachments jsonb not null default '[]'::jsonb,  -- [{ url, name, size, type, kind: 'image' | 'file', w, h }]
  gif         jsonb,                               -- { url, still, w, h, title }
  reactions   jsonb not null default '{}'::jsonb,  -- { "👍": [user id, …] }
  reply_to    uuid references public.chat_messages(id) on delete set null,
  created_at  timestamptz not null default now(),
  edited_at   timestamptz,
  deleted_at  timestamptz
);
create index if not exists chat_messages_chat_idx on public.chat_messages (chat_id, created_at desc);

alter table public.chats enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;

-- Am I in this chat?
create or replace function public.is_chat_member(p_chat_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.chat_members where chat_id = p_chat_id and user_id = auth.uid());
$$;

-- ── Policies (dropped first so a re-run is clean) ──
do $$
declare pol record;
begin
  for pol in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename in ('chats', 'chat_members', 'chat_messages')
  loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

create policy "chats_select_member" on public.chats
  for select using (public.is_chat_member(id));
create policy "chats_update_group_member" on public.chats
  for update using (kind = 'group' and public.is_chat_member(id))
  with check (kind = 'group' and public.is_chat_member(id));

create policy "chat_members_select" on public.chat_members
  for select using (public.is_chat_member(chat_id));
create policy "chat_members_update_own" on public.chat_members
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "chat_members_leave" on public.chat_members
  for delete using (user_id = auth.uid());

create policy "chat_messages_select" on public.chat_messages
  for select using (public.is_chat_member(chat_id));
create policy "chat_messages_insert" on public.chat_messages
  for insert with check (user_id = auth.uid() and public.is_chat_member(chat_id));
create policy "chat_messages_update_own" on public.chat_messages
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- A new message moves its chat to the top.
create or replace function public.chat_touch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.chats set last_message_at = new.created_at where id = new.chat_id;
  update public.chat_members set last_read_at = greatest(last_read_at, new.created_at)
    where chat_id = new.chat_id and user_id = new.user_id;
  return new;
end $$;
drop trigger if exists chat_messages_touch on public.chat_messages;
create trigger chat_messages_touch after insert on public.chat_messages
  for each row execute function public.chat_touch();

-- ── Functions ──

-- Start a chat with these people (you're added). One other person makes a
-- DM, and an existing DM between you two is reused. Returns the chat id.
create or replace function public.chat_start(p_team_id uuid, p_user_ids uuid[], p_name text default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_others uuid[];
  v_key text;
  v_id uuid;
begin
  if v_me is null or not public.is_team_member(p_team_id) then
    raise exception 'Not on this team';
  end if;
  select coalesce(array_agg(distinct u), '{}') into v_others
    from unnest(p_user_ids) u where u <> v_me;
  if array_length(v_others, 1) is null then
    raise exception 'Pick at least one person';
  end if;
  if exists (
    select 1 from unnest(v_others) u
    where not exists (select 1 from public.team_members m where m.team_id = p_team_id and m.user_id = u)
  ) then
    raise exception 'Everyone must be on this team';
  end if;

  if array_length(v_others, 1) = 1 and coalesce(trim(p_name), '') = '' then
    v_key := 'dm:' || p_team_id || ':' || least(v_me, v_others[1]) || ':' || greatest(v_me, v_others[1]);
    select id into v_id from public.chats where dm_key = v_key;
    if v_id is not null then return v_id; end if;
    insert into public.chats (team_id, kind, dm_key, created_by) values (p_team_id, 'dm', v_key, v_me) returning id into v_id;
  else
    insert into public.chats (team_id, kind, name, created_by)
      values (p_team_id, 'group', nullif(trim(p_name), ''), v_me) returning id into v_id;
  end if;

  insert into public.chat_members (chat_id, user_id, team_id)
    select v_id, u, p_team_id from unnest(array_append(v_others, v_me)) u
    on conflict do nothing;
  return v_id;
end $$;

-- Add people to a group you're in.
create or replace function public.chat_add_members(p_chat_id uuid, p_user_ids uuid[])
returns void
language plpgsql security definer set search_path = public
as $$
declare v_team uuid; v_kind text;
begin
  select team_id, kind into v_team, v_kind from public.chats where id = p_chat_id;
  if v_team is null or not public.is_chat_member(p_chat_id) then raise exception 'Not in this chat'; end if;
  if v_kind <> 'group' then raise exception 'Start a group to add people'; end if;
  insert into public.chat_members (chat_id, user_id, team_id)
    select p_chat_id, u, v_team from unnest(p_user_ids) u
    where exists (select 1 from public.team_members m where m.team_id = v_team and m.user_id = u)
    on conflict do nothing;
end $$;

-- React to a message (or take your reaction back).
create or replace function public.chat_react(p_message_id uuid, p_emoji text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_chat uuid; v_r jsonb; v_list jsonb; v_me text := auth.uid()::text;
begin
  select chat_id, reactions into v_chat, v_r from public.chat_messages where id = p_message_id for update;
  if v_chat is null or not public.is_chat_member(v_chat) then raise exception 'Not in this chat'; end if;
  if length(p_emoji) > 16 then raise exception 'Bad reaction'; end if;
  v_list := coalesce(v_r -> p_emoji, '[]'::jsonb);
  if v_list ? v_me then
    v_list := (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements_text(v_list) x where x <> v_me);
  else
    v_list := v_list || to_jsonb(v_me);
  end if;
  if jsonb_array_length(v_list) = 0 then v_r := v_r - p_emoji; else v_r := jsonb_set(v_r, array[p_emoji], v_list); end if;
  update public.chat_messages set reactions = v_r where id = p_message_id;
  return v_r;
end $$;

-- My chats on a team, newest first, with members, the last message and
-- how many I haven't read.
create or replace function public.chat_list(p_team_id uuid)
returns table (
  id uuid, kind text, name text, created_by uuid, last_message_at timestamptz,
  last_read_at timestamptz, muted boolean, members jsonb, last_message jsonb, unread int
)
language sql stable security definer set search_path = public
as $$
  select c.id, c.kind, c.name, c.created_by, c.last_message_at,
         me.last_read_at, me.muted,
         (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'last_read_at', m.last_read_at)), '[]'::jsonb)
            from public.chat_members m where m.chat_id = c.id) as members,
         (select to_jsonb(x) from (
            select lm.id, lm.user_id, lm.body, lm.created_at, lm.deleted_at,
                   jsonb_array_length(lm.attachments) as files, (lm.gif is not null) as has_gif
              from public.chat_messages lm where lm.chat_id = c.id
             order by lm.created_at desc limit 1) x) as last_message,
         (select count(*)::int from public.chat_messages um
           where um.chat_id = c.id and um.created_at > me.last_read_at
             and um.user_id is distinct from auth.uid() and um.deleted_at is null) as unread
    from public.chats c
    join public.chat_members me on me.chat_id = c.id and me.user_id = auth.uid()
   where c.team_id = p_team_id
   order by c.last_message_at desc;
$$;

grant execute on function public.chat_start(uuid, uuid[], text) to authenticated;
grant execute on function public.chat_add_members(uuid, uuid[]) to authenticated;
grant execute on function public.chat_react(uuid, text) to authenticated;
grant execute on function public.chat_list(uuid) to authenticated;

-- Live updates.
do $$ begin alter publication supabase_realtime add table public.chats;         exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.chat_members;  exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.chat_messages; exception when duplicate_object then null; end $$;

-- Done! ✅
