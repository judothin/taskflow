-- Saved themes: a person's own named looks (mode, accent, background, glass).
-- Safe to run more than once.

create table if not exists public.user_themes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  colors jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists user_themes_user_idx on public.user_themes (user_id, created_at desc);

alter table public.user_themes enable row level security;

drop policy if exists "user_themes own select" on public.user_themes;
drop policy if exists "user_themes own insert" on public.user_themes;
drop policy if exists "user_themes own update" on public.user_themes;
drop policy if exists "user_themes own delete" on public.user_themes;

create policy "user_themes own select" on public.user_themes for select to authenticated using (user_id = auth.uid());
create policy "user_themes own insert" on public.user_themes for insert to authenticated with check (user_id = auth.uid());
create policy "user_themes own update" on public.user_themes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "user_themes own delete" on public.user_themes for delete to authenticated using (user_id = auth.uid());
