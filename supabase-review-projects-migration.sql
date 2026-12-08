-- Review posts belong to a project, so each project gets its own Review tab.
-- Run after supabase-projects-migration.sql. Safe to run more than once.

alter table public.review_posts
  add column if not exists project_id uuid references public.projects(id) on delete set null;

create index if not exists review_posts_project_idx on public.review_posts (project_id);

-- Every existing post goes in the team's first project (Web for Palmer).
update public.review_posts r
   set project_id = (
     select p.id from public.projects p
      where p.team_id = r.team_id and not p.archived
      order by p.position, p.created_at limit 1)
 where r.project_id is null;

-- New posts without a project land in the team's first one, like tasks.
-- (tasks_default_project only reads team_id and project_id, so it fits.)
drop trigger if exists review_posts_default_project on public.review_posts;
create trigger review_posts_default_project before insert on public.review_posts
  for each row execute function public.tasks_default_project();

select count(*) filter (where project_id is not null) as in_projects, count(*) as total
  from public.review_posts;
