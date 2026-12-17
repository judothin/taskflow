-- ============================================================
-- TaskFlow — Whoever creates a project picks which teams see it
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once. Needs supabase-org-teams-migration.sql first.
-- ============================================================
--
-- Before: only owners and admins could choose a project's teams.
-- Now the person who created a project can too (when creating it, or
-- later), and they always keep seeing their own project, even if they
-- limit it to teams they're not on.

-- The creator always sees their project.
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
        or p.created_by = auth.uid()
        or not exists (select 1 from public.project_teams pt where pt.project_id = p.id)
        or exists (
          select 1 from public.project_teams pt
          join public.org_team_members m on m.org_team_id = pt.org_team_id
          where pt.project_id = p.id and m.user_id = auth.uid()
        )
      )
  );
$$;

-- May the caller set this project's teams? Owners and admins, or whoever
-- created it, and only with teams from the project's own organization.
create or replace function public.can_set_project_teams(p_project_id uuid, p_org_team_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    join public.org_teams t on t.id = p_org_team_id and t.org_id = p.team_id
    where p.id = p_project_id
      and public.is_team_member(p.team_id)
      and (public.is_team_admin(p.team_id) or p.created_by = auth.uid())
  );
$$;

drop policy if exists "project_teams_write"  on public.project_teams;
drop policy if exists "project_teams_insert" on public.project_teams;
drop policy if exists "project_teams_update" on public.project_teams;
drop policy if exists "project_teams_delete" on public.project_teams;
create policy "project_teams_insert" on public.project_teams for insert
  with check (public.can_set_project_teams(project_id, org_team_id));
create policy "project_teams_update" on public.project_teams for update
  using (public.can_set_project_teams(project_id, org_team_id))
  with check (public.can_set_project_teams(project_id, org_team_id));
create policy "project_teams_delete" on public.project_teams for delete
  using (public.can_set_project_teams(project_id, org_team_id));

-- Done! ✅
