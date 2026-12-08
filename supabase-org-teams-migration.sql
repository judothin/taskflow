-- ============================================================
-- TaskFlow — Organizations, teams inside them, and project access
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- What the app calls an organization is still the `teams` table (and
-- team_members its people, with owner/admin/member roles), so nothing that
-- reads tasks by team_id has to change. Inside an organization:
--
-- 1. org_teams: its teams (Design, Dev, …). Owners and admins manage them.
-- 2. org_team_members: who's on which team. People pick their own team
--    when they first join (pick_my_team); owners and admins can move
--    anyone after that.
-- 3. project_teams: which teams can see a project. A project with no rows
--    here is open to the whole organization; with rows, only those teams
--    (plus owners and admins) see it and its tasks and reviews.

-- ── 1. Teams ──────────────────────────────────────────────────
create table if not exists public.org_teams (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.teams(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  color      text not null default '#4f7cff',
  position   integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists org_teams_org_idx on public.org_teams (org_id, position);

-- ── 2. Who's on which team ────────────────────────────────────
create table if not exists public.org_team_members (
  org_team_id uuid not null references public.org_teams(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (org_team_id, user_id)
);
create index if not exists org_team_members_user_idx on public.org_team_members (user_id);

-- ── 3. Which teams see which project ──────────────────────────
create table if not exists public.project_teams (
  project_id  uuid not null references public.projects(id) on delete cascade,
  org_team_id uuid not null references public.org_teams(id) on delete cascade,
  primary key (project_id, org_team_id)
);
create index if not exists project_teams_team_idx on public.project_teams (org_team_id);

-- ── Helpers ───────────────────────────────────────────────────
create or replace function public.org_of_team(p_org_team_id uuid)
returns uuid
language sql stable security definer set search_path = public
as $$ select org_id from public.org_teams where id = p_org_team_id; $$;

-- Can the caller see this project? Owners/admins always; otherwise it's
-- open (no teams set) or they're on one of its teams.
create or replace function public.can_see_project(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project_id
      and public.is_team_member(p.team_id)
      and (
        public.is_team_admin(p.team_id)
        or not exists (select 1 from public.project_teams pt where pt.project_id = p.id)
        or exists (
          select 1 from public.project_teams pt
          join public.org_team_members m on m.org_team_id = pt.org_team_id
          where pt.project_id = p.id and m.user_id = auth.uid()
        )
      )
  );
$$;

-- Your first pick of a team, right after joining. Once you're on a team,
-- only owners and admins can change it.
create or replace function public.pick_my_team(p_org_team_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.org_teams where id = p_org_team_id;
  if v_org is null then raise exception 'That team doesn''t exist'; end if;
  if not public.is_team_member(v_org) then raise exception 'You''re not in this organization'; end if;
  if not public.is_team_admin(v_org) and exists (
    select 1 from public.org_team_members m join public.org_teams t on t.id = m.org_team_id
    where t.org_id = v_org and m.user_id = auth.uid()
  ) then
    raise exception 'You''re already on a team. Ask an admin to move you.';
  end if;
  insert into public.org_team_members (org_team_id, user_id) values (p_org_team_id, auth.uid())
  on conflict do nothing;
end;
$$;
grant execute on function public.pick_my_team(uuid) to authenticated;

-- ── Policies: teams, membership, project access ───────────────
alter table public.org_teams        enable row level security;
alter table public.org_team_members enable row level security;
alter table public.project_teams    enable row level security;

drop policy if exists "org_teams_select" on public.org_teams;
drop policy if exists "org_teams_write"  on public.org_teams;
create policy "org_teams_select" on public.org_teams for select using (public.is_team_member(org_id));
create policy "org_teams_write"  on public.org_teams for all
  using (public.is_team_admin(org_id)) with check (public.is_team_admin(org_id));

drop policy if exists "org_team_members_select" on public.org_team_members;
drop policy if exists "org_team_members_write"  on public.org_team_members;
create policy "org_team_members_select" on public.org_team_members for select
  using (public.is_team_member(public.org_of_team(org_team_id)));
create policy "org_team_members_write" on public.org_team_members for all
  using (public.is_team_admin(public.org_of_team(org_team_id)))
  with check (public.is_team_admin(public.org_of_team(org_team_id)));

drop policy if exists "project_teams_select" on public.project_teams;
drop policy if exists "project_teams_write"  on public.project_teams;
create policy "project_teams_select" on public.project_teams for select
  using (public.is_team_member(public.org_of_team(org_team_id)));
create policy "project_teams_write" on public.project_teams for all
  using (public.is_team_admin(public.org_of_team(org_team_id)))
  with check (public.is_team_admin(public.org_of_team(org_team_id)));

-- ── Policies: projects, tasks and reviews follow project access ──
drop policy if exists "projects_select_team" on public.projects;
drop policy if exists "projects_update_team" on public.projects;
drop policy if exists "projects_delete_team" on public.projects;
create policy "projects_select_team" on public.projects for select using (public.can_see_project(id));
create policy "projects_update_team" on public.projects for update using (public.can_see_project(id));
create policy "projects_delete_team" on public.projects for delete using (public.can_see_project(id));

drop policy if exists "tasks_select_team" on public.tasks;
drop policy if exists "tasks_insert_team" on public.tasks;
drop policy if exists "tasks_update_team" on public.tasks;
drop policy if exists "tasks_delete_team" on public.tasks;
create policy "tasks_select_team" on public.tasks for select
  using (public.is_team_member(team_id) and (project_id is null or public.can_see_project(project_id)));
create policy "tasks_insert_team" on public.tasks for insert
  with check (public.is_team_member(team_id) and (project_id is null or public.can_see_project(project_id)));
create policy "tasks_update_team" on public.tasks for update
  using (public.is_team_member(team_id) and (project_id is null or public.can_see_project(project_id)));
create policy "tasks_delete_team" on public.tasks for delete
  using (public.is_team_member(team_id) and (project_id is null or public.can_see_project(project_id)));

drop policy if exists "review_posts_select_team" on public.review_posts;
create policy "review_posts_select_team" on public.review_posts for select
  using (public.is_team_member(team_id) and (project_id is null or public.can_see_project(project_id)));

-- Live updates for the settings page and the sidebar.
do $$ begin alter publication supabase_realtime add table public.org_teams;
exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.org_team_members;
exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.project_teams;
exception when duplicate_object then null; end $$;

notify pgrst, 'reload schema';
