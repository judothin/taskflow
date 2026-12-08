-- ============================================================
-- TaskFlow — More than one person on a task (and its subtasks)
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- 1. tasks.assignee_ids holds everyone on a task. assignee_id stays as the
--    first of them, so anything that still reads or writes only that column
--    (the WordPress plugin, older code) keeps working: a trigger keeps the
--    two in step whichever one is written.
-- 2. Subtasks (the tasks.subtasks JSON) carry assignee_ids too. Subtasks
--    nobody was put on get their task's people, like new subtasks do.

alter table public.tasks add column if not exists assignee_ids uuid[] not null default '{}';
create index if not exists tasks_assignee_ids_idx on public.tasks using gin (assignee_ids);

update public.tasks
   set assignee_ids = array[assignee_id]
 where assignee_id is not null and assignee_ids = '{}';

create or replace function public.tasks_sync_assignees()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(array_length(new.assignee_ids, 1), 0) > 0 then
      new.assignee_id := new.assignee_ids[1];
    elsif new.assignee_id is not null then
      new.assignee_ids := array[new.assignee_id];
    end if;
  else
    if new.assignee_ids is distinct from old.assignee_ids then
      new.assignee_id := new.assignee_ids[1];
    elsif new.assignee_id is distinct from old.assignee_id then
      new.assignee_ids := case when new.assignee_id is null then '{}'::uuid[] else array[new.assignee_id] end;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_sync_assignees on public.tasks;
create trigger tasks_sync_assignees before insert or update on public.tasks
  for each row execute function public.tasks_sync_assignees();

-- Subtasks: an old single assignee_id becomes assignee_ids; unassigned ones
-- get their task's people.
update public.tasks t
   set subtasks = (
     select jsonb_agg(
       case
         when s ? 'assignee_ids' and jsonb_array_length(s->'assignee_ids') > 0 then s - 'assignee_id'
         when s ? 'assignee_id' and s->>'assignee_id' is not null
           then (s - 'assignee_id') || jsonb_build_object('assignee_ids', jsonb_build_array(s->>'assignee_id'))
         else (s - 'assignee_id') || jsonb_build_object('assignee_ids', to_jsonb(t.assignee_ids))
       end
       order by ord)
     from jsonb_array_elements(t.subtasks) with ordinality as e(s, ord)
   )
 where jsonb_typeof(t.subtasks) = 'array'
   and jsonb_array_length(t.subtasks) > 0;

notify pgrst, 'reload schema';
