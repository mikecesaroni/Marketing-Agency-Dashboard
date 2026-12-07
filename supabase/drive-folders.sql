-- Drive folders the CRM makes for a client when their form comes in.
--
-- The parent folder id is a setting an admin pastes (WCM Client Media is the
-- name on Drive; the id is not written in the app). The service account
-- already used to read Drive creates the folder under that parent. No OAuth
-- client and no refresh token are stored.
--
-- client_message_enabled defaults off. The function never emails or texts
-- the client, even if this column is turned on later. A person copies the
-- message from the client page.
--
-- link_sharing is edit (anyone with the link can add files) or view. Changing
-- it does not rewrite folders that already exist and does not rewrite the
-- message. Staff press "Apply link sharing" on a client to set it on a
-- folder that is already linked.
--
-- Run this whole file in the SQL editor. Safe to run more than once.
-- Needs pg_net, functions_url() (supabase/roadmap-email.sql) and cron_key()
-- (supabase/cron-key.sql), which the roadmap email already uses.

create extension if not exists pg_net;

-- The one row of settings. The browser may read it. It may not write it:
-- the edge function writes, after it has checked the caller is an admin
-- and, for the parent, that Drive can see the folder.
create table if not exists public.drive_folder_settings (
  id integer primary key check (id = 1),
  parent_folder_id text,
  parent_folder_name text,
  link_sharing text not null default 'edit' check (link_sharing in ('edit', 'view')),
  client_message_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text
);

comment on table public.drive_folder_settings is
  'Where new client media folders are created, and whether a new link is editable by anyone who has it. The client message is never sent from here.';

comment on column public.drive_folder_settings.client_message_enabled is
  'Defaults off. The Drive function does not email or text the client even when this is true.';

comment on column public.drive_folder_settings.link_sharing is
  'edit: anyone with the link can add files. view: anyone with the link can look. Changing this does not rewrite the client message.';

insert into public.drive_folder_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.drive_folder_settings enable row level security;

drop policy if exists drive_folder_settings_read on public.drive_folder_settings;
create policy drive_folder_settings_read on public.drive_folder_settings
  for select to authenticated
  using (true);

revoke all on table public.drive_folder_settings from public, anon, authenticated;
grant select on table public.drive_folder_settings to authenticated;
grant all on table public.drive_folder_settings to service_role;
revoke truncate, references, trigger on table public.drive_folder_settings from anon, authenticated;

-- One row per client. The primary key is the lock: a second create does not
-- insert a second job. The browser cannot read this.
create table if not exists public.drive_folder_jobs (
  client_id uuid primary key references public.clients (id) on delete cascade,
  status text not null default 'creating' check (status in ('creating', 'created', 'skipped', 'failed')),
  folder_id text,
  folder_name text,
  source text,
  detail text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

comment on table public.drive_folder_jobs is
  'One Drive-folder attempt per client. The folder id is saved here as soon as Drive returns it, so a retry links that folder instead of making another.';

alter table public.drive_folder_jobs enable row level security;

-- A policy that matches nobody, so a later "open every table to staff" pass
-- sees a policy and does not add one. The grant below still gives staff nothing.
drop policy if exists drive_folder_jobs_none on public.drive_folder_jobs;
create policy drive_folder_jobs_none on public.drive_folder_jobs
  for select to authenticated
  using (false);

revoke all on table public.drive_folder_jobs from public, anon, authenticated;
grant all on table public.drive_folder_jobs to service_role;
revoke truncate, references, trigger on table public.drive_folder_jobs from anon, authenticated;

-- What was created, and what failed. Staff can read it. They cannot write it.
create table if not exists public.drive_folder_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  folder_id text,
  folder_name text,
  source text,
  detail text,
  created_at timestamptz not null default now()
);

comment on table public.drive_folder_log is
  'A folder the CRM created, or a create that failed. Skips are not logged.';

create index if not exists drive_folder_log_client_idx
  on public.drive_folder_log (client_id, created_at desc);

alter table public.drive_folder_log enable row level security;

drop policy if exists drive_folder_log_read on public.drive_folder_log;
create policy drive_folder_log_read on public.drive_folder_log
  for select to authenticated
  using (true);

revoke all on table public.drive_folder_log from public, anon, authenticated;
grant select on table public.drive_folder_log to authenticated;
grant all on table public.drive_folder_log to service_role;
revoke truncate, references, trigger on table public.drive_folder_log from anon, authenticated;

-- Why the last "anyone with the link" attempt failed, if it did. The folder
-- link stays. Empty when the last attempt worked.
alter table public.clients add column if not exists drive_share_error text;

comment on column public.clients.drive_share_error is
  'Set when Drive refused to open the linked folder for anyone with the link. The folder id is kept. Cleared when a later attempt works.';

-- The form has been sent in for the first time: ask the function to make the
-- folder. A later edit of the form does not ask again. The client's answers
-- are saved even if this call fails.
create or replace function public.drive_folder_on_form() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base text;
begin
  begin
    if old.intake_submitted_at is null
       and new.intake_submitted_at is not null
       and coalesce(new.revoked, false) = false
       and new.client_id is not null then
      base := public.functions_url();
      if base is not null then
        perform net.http_post(
          url := base || '/drive-folders',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-key', public.cron_key()
          ),
          body := jsonb_build_object(
            'action', 'ensure',
            'client_id', new.client_id,
            'source', 'form'
          ),
          timeout_milliseconds := 60000
        );
      end if;
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;

revoke all on function public.drive_folder_on_form() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'drive_folder_on_form'
      and tgrelid = 'public.onboarding_links'::regclass
      and not tgisinternal
  ) then
    create trigger drive_folder_on_form
      after update of intake_submitted_at on public.onboarding_links
      for each row execute function public.drive_folder_on_form();
  end if;
end $$;
