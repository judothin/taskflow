-- ============================================================
-- TaskFlow — Projects + per-person focus
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- 1. projects: a team's projects (Asana-style), each with a colour.
--    tasks.project_id puts a task in one.
-- 2. Palmer Industries gets a "Web" project, and every task it already has
--    goes into it.
-- 3. queue (the focus list) becomes per person: each row belongs to one
--    user (user_id), and `now` marks what they're working on right now.
--    Focusing a task only puts it in *your* focus.

-- ── 1. projects ───────────────────────────────────────────────
create table if not exists public.projects (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references public.teams(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  color       text not null default '#4f7cff',
  description text not null default '',
  position    integer not null default 0,
  archived    boolean not null default false,
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- An older projects table (dropped by the redesign) may still be around
-- with other columns: make sure the ones we use exist.
alter table public.projects add column if not exists name        text;
alter table public.projects add column if not exists color       text not null default '#4f7cff';
alter table public.projects add column if not exists description text not null default '';
alter table public.projects add column if not exists position    integer not null default 0;
alter table public.projects add column if not exists archived    boolean not null default false;
-- …and that its old required columns don't block new rows.
do $$ begin alter table public.projects alter column title drop not null;
exception when undefined_column then null; end $$;

create index if not exists projects_team_idx on public.projects (team_id, position);

alter table public.projects enable row level security;
drop policy if exists "projects_select_team" on public.projects;
drop policy if exists "projects_insert_team" on public.projects;
drop policy if exists "projects_update_team" on public.projects;
drop policy if exists "projects_delete_team" on public.projects;
create policy "projects_select_team" on public.projects for select using (public.is_team_member(team_id));
create policy "projects_insert_team" on public.projects for insert with check (public.is_team_member(team_id));
create policy "projects_update_team" on public.projects for update using (public.is_team_member(team_id));
create policy "projects_delete_team" on public.projects for delete using (public.is_team_member(team_id));

do $$ begin alter publication supabase_realtime add table public.projects;
exception when duplicate_object then null; end $$;

-- Tasks live in a project. Deleting a project leaves its tasks unfiled.
alter table public.tasks add column if not exists project_id uuid references public.projects(id) on delete set null;
create index if not exists tasks_project_idx on public.tasks (project_id);

-- A task made anywhere without a project (the dev-comments plugin, note
-- scans, guest submissions) goes into the team's first project.
create or replace function public.tasks_default_project()
returns trigger language plpgsql as $$
begin
  if new.project_id is null and new.team_id is not null then
    select id into new.project_id from public.projects
     where team_id = new.team_id and not archived
     order by position, created_at limit 1;
  end if;
  return new;
end $$;
drop trigger if exists tasks_default_project on public.tasks;
create trigger tasks_default_project before insert on public.tasks
  for each row execute function public.tasks_default_project();


-- ── 2. Palmer Industries → "Web" ──────────────────────────────
do $$
declare
  t record;
  v_project uuid;
begin
  for t in select id from public.teams where name ilike '%palmer%' loop
    select id into v_project from public.projects where team_id = t.id and name = 'Web' limit 1;
    if v_project is null then
      insert into public.projects (team_id, name, color, position, created_by)
      values (t.id, 'Web', '#4f7cff', 0, null)
      returning id into v_project;
    end if;
    update public.tasks set project_id = v_project where team_id = t.id and project_id is null;
  end loop;
end $$;


-- ── 3. Focus per person ───────────────────────────────────────
alter table public.queue add column if not exists user_id uuid references auth.users(id) on delete cascade default auth.uid();
alter table public.queue add column if not exists now boolean not null default false;

-- The old rule was one row per task for the whole team, which would stop
-- two people focusing the same task.
alter table public.queue drop constraint if exists queue_task_id_key;
drop index if exists public.queue_task_id_key;

-- Existing queue rows were team-wide. Give each one to the person the task
-- is assigned to, or else whoever created it; rows with neither go.
update public.queue q
   set user_id = coalesce(t.assignee_id, t.created_by)
  from public.tasks t
 where t.id = q.task_id and q.user_id is null;
delete from public.queue where user_id is null;

-- Tasks already "in progress" become that person's current focus.
insert into public.queue (task_id, team_id, user_id, position, now)
select t.id, t.team_id, coalesce(t.assignee_id, t.created_by), 0, true
  from public.tasks t
 where t.status = 'in_progress'
   and coalesce(t.assignee_id, t.created_by) is not null
   and not exists (
     select 1 from public.queue q
      where q.task_id = t.id and q.user_id = coalesce(t.assignee_id, t.created_by)
   );
update public.queue q set now = true
  from public.tasks t
 where t.id = q.task_id and t.status = 'in_progress' and q.now = false;

-- One row per person per task.
delete from public.queue a using public.queue b
 where a.user_id = b.user_id and a.task_id = b.task_id and a.ctid < b.ctid;
create unique index if not exists queue_user_task_uidx on public.queue (user_id, task_id);
create index if not exists queue_user_idx on public.queue (user_id, team_id, position);

-- Done! ✅
