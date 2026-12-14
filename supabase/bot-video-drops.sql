-- Bot door: a finished video, dropped the way the Content page drops one.
--
-- The editor's drop (src/lib/adVideoStore.js uploadVideo) puts the MP4 in
-- the client-files bucket and writes one client_files row. That row is the
-- queue. video-sweep sends it to Meta, copy-ahead transcribes it and writes
-- the words, and publish is the same call as any other clip. This file does
-- not change that flow.
--
-- A Bot cannot put 50 MB through the door as base64. prepare_video_drop
-- checks the request and returns a signed upload address. The Bot PUTs the
-- file there. confirm_video_drop checks the object, then writes the same
-- client_files row. The pending row below is only the handshake. It is not
-- the queue.
--
-- The tick lives in act_limits, the same place as the other you_may
-- switches. This does not add a column on bot_keys. Full access turns the
-- switch on (handsPowers) unless the key has drop_videos set to false:
-- an explicit off overrides full access. This file does not turn it on
-- for any key.
--
-- Run this whole file in the SQL editor. Safe to run more than once.
-- No storage policy change: the door signs the upload with the service
-- role, for one path it chose. The bucket's existing policies are untouched.

create table if not exists public.bot_video_uploads (
  id uuid primary key default gen_random_uuid(),
  bot text not null,
  client_id uuid not null references public.clients(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  content_type text not null,
  size_bytes bigint not null,
  width integer not null,
  height integer not null,
  note text,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'refused')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists bot_video_uploads_bot_idx on public.bot_video_uploads (bot, created_at desc);

alter table public.bot_video_uploads enable row level security;

revoke all on table public.bot_video_uploads from public, anon, authenticated;
grant select, insert, update, delete on table public.bot_video_uploads to service_role;

comment on table public.bot_video_uploads is 'A Bot video drop waiting for the file to land. The Bot door (service role) is the only writer. The queue item is the client_files row confirm writes, not this row.';

create or replace function public.bot_drop_videos_set(
  p_id uuid,
  p_on boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  v_limits jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change what a Bot may do.';
  end if;
  select b.id, b.act_limits, b.revoked_at, b.can_act into k from public.bot_keys b where b.id = p_id;
  if k.id is null or k.revoked_at is not null then
    raise exception 'That Bot key is not open.';
  end if;
  if not k.can_act then
    raise exception 'Let this Bot act on its own first. Dropping videos is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('drop_videos', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;

revoke all on function public.bot_drop_videos_set(uuid, boolean) from public, anon;
grant execute on function public.bot_drop_videos_set(uuid, boolean) to authenticated;
