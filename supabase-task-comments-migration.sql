-- ══════════════════════════════════════════════════════════════
-- Task comments: a thread on every task, with @mentions, likes and files.
-- Safe to re-run. Needs public.is_team_member (from the review migration).
-- ══════════════════════════════════════════════════════════════

create table if not exists public.task_comments (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references public.tasks(id) on delete cascade,
  team_id     uuid not null references public.teams(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete set null default auth.uid(),
  body        text not null default '',
  mentions    uuid[] not null default '{}',
  likes       uuid[] not null default '{}',
  attachments jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  edited_at   timestamptz
);
create index if not exists task_comments_task_idx on public.task_comments (task_id, created_at);
create index if not exists task_comments_team_idx on public.task_comments (team_id, created_at desc);

alter table public.task_comments enable row level security;

-- Policies (dropped first so a re-run is clean).
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'task_comments'
  loop
    execute format('drop policy %I on public.task_comments', pol.policyname);
  end loop;
end $$;

create policy "task_comments_select_team" on public.task_comments
  for select using (public.is_team_member(team_id));
-- You post as yourself, on a task that belongs to the team you name.
create policy "task_comments_insert_own" on public.task_comments
  for insert with check (
    user_id = auth.uid()
    and public.is_team_member(team_id)
    and exists (select 1 from public.tasks t where t.id = task_id and t.team_id = task_comments.team_id)
  );
create policy "task_comments_update_own" on public.task_comments
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "task_comments_delete_own" on public.task_comments
  for delete using (user_id = auth.uid());

-- Like / unlike anyone's comment (likes can't be written directly by others).
create or replace function public.task_comment_like(p_comment_id uuid)
returns uuid[] language plpgsql security definer set search_path = public as $$
declare v_team uuid; v_likes uuid[];
begin
  select team_id into v_team from public.task_comments where id = p_comment_id;
  if v_team is null or not public.is_team_member(v_team) then
    raise exception 'Comment not found';
  end if;
  update public.task_comments
     set likes = case when auth.uid() = any(likes) then array_remove(likes, auth.uid())
                      else array_append(likes, auth.uid()) end
   where id = p_comment_id
   returning likes into v_likes;
  return v_likes;
end $$;
grant execute on function public.task_comment_like(uuid) to authenticated;

-- Live updates.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'task_comments') then
    alter publication supabase_realtime add table public.task_comments;
  end if;
end $$;
