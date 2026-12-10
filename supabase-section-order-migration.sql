-- ============================================================
-- TaskFlow — Your own order for a project's sections
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- Everyone can put a project's sections in the order they like; it only
-- changes what they see. Stored per person as { project id: [section keys] }.
-- Until this runs, the order is kept in the browser only.

alter table public.user_preferences add column if not exists section_order jsonb;

-- Your own tabs on each project: { project id: [tab ids] }.
alter table public.user_preferences add column if not exists project_tabs jsonb;

notify pgrst, 'reload schema';
