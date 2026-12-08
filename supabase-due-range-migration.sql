-- ============================================================
-- TaskFlow — due date ranges
-- Run in: Supabase Dashboard > SQL Editor > New Query
-- ------------------------------------------------------------
-- A task is due on one day (due_date) or over a range: due_start → due_date.
-- due_date stays the last day, so lateness and reminders don't change.
-- ============================================================

alter table public.tasks add column if not exists due_start date;

-- Done! ✅
