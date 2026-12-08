-- "Needs work" no longer has to say what: a review made from a task can be
-- sent straight back, and the task's subtasks say what's left.
-- Same as review_decide in supabase-review-migration.sql, minus the note check.
-- Safe to run more than once.

create or replace function public.review_decide(p_post_id uuid, p_verdict text, p_note text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_post public.review_posts;
begin
  if p_verdict not in ('approved', 'needs_work') then
    raise exception 'Unknown verdict';
  end if;
  if not public.is_review_reviewer(p_post_id) then
    raise exception 'Only an assigned reviewer can decide this';
  end if;
  select * into v_post from public.review_posts where id = p_post_id for update;
  if v_post.status <> 'pending' then
    raise exception 'This has already been decided';
  end if;

  perform set_config('taskflow.review_rpc', 'on', true);
  update public.review_posts
  set status = p_verdict, decided_by = auth.uid(), decided_at = now()
  where id = p_post_id;

  insert into public.review_events (post_id, team_id, round, kind, actor, note)
  values (p_post_id, v_post.team_id, v_post.round, p_verdict, auth.uid(), coalesce(trim(p_note), ''));
  perform set_config('taskflow.review_rpc', '', true);
end;
$$;
