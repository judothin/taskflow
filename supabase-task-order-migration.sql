-- ============================================================
-- TaskFlow — Your own order for tasks (drag them anywhere they're listed)
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- Dragging a task puts it where you want it; it only changes what you see.
-- Stored per person as { project id | 'mine': [task ids] }.
-- Until this runs, the order is kept in the browser only.

alter table public.user_preferences add column if not exists task_order jsonb;

notify pgrst, 'reload schema';
