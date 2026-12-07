-- What was put in a client's Meta media library, by a Bot or by the team.
--
-- 2026-12-07: pictures and videos can go into the ad account's media library
-- without an ad, an ad set or a campaign being made. This is the list the
-- client page shows, and the list a Bot reads with media_uploads.
--
-- The rows are written by meta-publish, which is the function that talks to
-- Meta, with the service role. The team can read them. Nobody signed in
-- inserts or changes one from the browser.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

create table if not exists public.media_uploads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  -- The bot key's name, or the signed-in team member's name.
  who text not null,
  who_kind text not null check (who_kind in ('bot', 'team')),
  label text not null,
  media_type text not null check (media_type in ('image', 'video')),
  -- The image hash, or the video id. Empty when Meta said no.
  meta_id text,
  status text not null check (status in ('uploaded', 'failed')),
  error text,
  created_at timestamptz not null default now()
);

create index if not exists media_uploads_client_idx on public.media_uploads (client_id, created_at desc);

alter table public.media_uploads enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'media_uploads' and policyname = 'media_uploads_read') then
    create policy media_uploads_read on public.media_uploads for select to authenticated using (true);
  end if;
end $$;
