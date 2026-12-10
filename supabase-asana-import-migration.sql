-- ============================================================
-- TaskFlow — Importing projects from Asana
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- Imported tasks are marked with where they came from, so bringing over a
-- project doesn't fill everyone's inbox with "Assigned to you" for work
-- that was already assigned in Asana. Imports work before this runs; they
-- just aren't marked.

alter table public.tasks add column if not exists source text;

notify pgrst, 'reload schema';

-- Comments brought over from Asana are marked the same way, so importing
-- them doesn't notify everyone on the task.
alter table public.task_comments add column if not exists source text;

notify pgrst, 'reload schema';
