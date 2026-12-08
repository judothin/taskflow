-- ============================================================
-- TaskFlow — Project icons and images
-- Run this in: Supabase Dashboard > SQL Editor > New Query
-- Safe to run more than once.
-- ============================================================
--
-- A project can show an icon (one of the app's icon names, drawn on its
-- colour) or an image (a public URL in the task-images bucket, under
-- projects/<team id>/). The image wins when both are set; neither means
-- the plain colour square.

alter table public.projects add column if not exists icon      text;
alter table public.projects add column if not exists image_url text;

notify pgrst, 'reload schema';
