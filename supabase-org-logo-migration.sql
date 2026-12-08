-- ============================================================
-- TaskFlow — Organization logo
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- An organization (the `teams` table) can have a logo, shown to everyone in
-- it in the top-left corner. Owners and admins set it (set_org_logo); the
-- image itself lives in the task-images bucket under org-logos/<org id>/.

alter table public.teams add column if not exists logo_url text;

create or replace function public.set_org_logo(p_team_id uuid, p_url text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_team_admin(p_team_id) then
    raise exception 'Only owners and admins can change the logo';
  end if;
  update public.teams set logo_url = nullif(trim(coalesce(p_url, '')), '') where id = p_team_id;
end;
$$;
grant execute on function public.set_org_logo(uuid, text) to authenticated;

notify pgrst, 'reload schema';
