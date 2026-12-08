-- Reviews come from tasks: "Ready for review" on a task makes its review
-- post, linked here. Older posts have no task and stay as they are.
-- Safe to run more than once.

alter table public.review_posts
  add column if not exists task_id uuid references public.tasks(id) on delete set null;

create index if not exists review_posts_task_idx on public.review_posts (task_id);

select count(*) as posts, count(task_id) as from_tasks from public.review_posts;
