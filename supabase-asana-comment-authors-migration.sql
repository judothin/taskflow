-- ============================================================
-- TaskFlow — Asana comments keep their authors
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once. Needs supabase-task-comments-migration.sql
-- and supabase-asana-import-migration.sql first.
-- ============================================================
--
-- Importing from Asana can now post each comment as the teammate who
-- wrote it in Asana, instead of as whoever ran the import. That's only
-- allowed for imported comments (source = 'asana'), only as someone in
-- the same organization, and imported_by always records who really
-- posted it. The app marks these comments "from Asana".

alter table public.task_comments add column if not exists imported_by uuid
  references auth.users(id) on delete set null default auth.uid();

drop policy if exists "task_comments_insert_own" on public.task_comments;
create policy "task_comments_insert_own" on public.task_comments
  for insert with check (
    public.is_team_member(team_id)
    and exists (select 1 from public.tasks t where t.id = task_id and t.team_id = task_comments.team_id)
    and (
      user_id = auth.uid()
      or (
        source = 'asana'
        and imported_by = auth.uid()
        and exists (
          select 1 from public.team_members tm
          where tm.team_id = task_comments.team_id and tm.user_id = task_comments.user_id
        )
      )
    )
  );

-- Whoever imported a comment can delete it again (to redo an import).
drop policy if exists "task_comments_delete_own" on public.task_comments;
create policy "task_comments_delete_own" on public.task_comments
  for delete using (user_id = auth.uid() or (source = 'asana' and imported_by = auth.uid()));

-- Done! ✅
