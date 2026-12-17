-- ============================================================
-- TaskFlow — custom fields per project
-- Run in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ------------------------------------------------------------
-- 1. projects.custom_fields: the project's fields, in order, as
--    [{ id, name, type, options? }]. type is text, number, select,
--    date, person or checkbox; options (select only) are
--    [{ id, label, color }].
-- 2. tasks.custom: a task's values, { <field id>: value }.
-- 3. Only the project's creator, or the organization's owners and
--    admins, can change a project's fields. Anyone who can edit a task
--    can fill them in.
-- ============================================================

alter table public.projects add column if not exists custom_fields jsonb;
alter table public.tasks add column if not exists custom jsonb not null default '{}'::jsonb;

create or replace function public.projects_guard_custom_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.custom_fields is distinct from old.custom_fields
     and auth.uid() is not null
     and not (old.created_by = auth.uid() or public.is_team_admin(old.team_id)) then
    raise exception 'Only the project''s creator or the organization''s owners and admins can change its fields';
  end if;
  return new;
end $$;

drop trigger if exists projects_guard_custom_fields on public.projects;
create trigger projects_guard_custom_fields before update on public.projects
  for each row execute function public.projects_guard_custom_fields();

-- Done! ✅
