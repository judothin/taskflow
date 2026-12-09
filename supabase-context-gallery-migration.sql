-- Inspo galleries on the Context board.
-- A gallery is a context post with images: a title, a bunch of pictures,
-- and (optionally) the project it's for. Each image keeps where it sits on
-- the gallery's board, so an arrangement is shared by the whole team.
--
--   images: [{ url, name, w, h, x, y, size }]  (x, y, size: board position)
--
-- Safe to run more than once.

alter table public.context_entries
  add column if not exists images jsonb not null default '[]'::jsonb;

alter table public.context_entries
  add column if not exists project_id uuid references public.projects(id) on delete set null;

-- PostgREST picks up the new columns.
notify pgrst, 'reload schema';
