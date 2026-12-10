-- ============================================================
-- TaskFlow — Custom sections per project
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- A project's sections (Open, In progress, On hold, Critical, …) are the
-- statuses its tasks move between. projects.sections holds them in order as
-- [{ key, label, color }]; null means the default four. "Completed" is
-- always there and isn't stored.
--
-- 1. projects.sections
-- 2. tasks.status takes any section key, not just the four built-in ones.
-- 3. Only the project's creator, or the organization's owners and admins,
--    can change a project's sections.

-- ── 1. Sections ───────────────────────────────────────────────
alter table public.projects add column if not exists sections jsonb;

-- ── 2. Any status ─────────────────────────────────────────────
alter table public.tasks drop constraint if exists tasks_status_check;
alter table public.tasks add constraint tasks_status_check
  check (char_length(status) between 1 and 40);

-- ── 3. Who can change them ────────────────────────────────────
create or replace function public.projects_guard_sections()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sections is distinct from old.sections
     and auth.uid() is not null
     and not (old.created_by = auth.uid() or public.is_team_admin(old.team_id)) then
    raise exception 'Only the project''s creator or the organization''s owners and admins can change its sections';
  end if;
  return new;
end $$;

drop trigger if exists projects_guard_sections on public.projects;
create trigger projects_guard_sections before update on public.projects
  for each row execute function public.projects_guard_sections();

notify pgrst, 'reload schema';
