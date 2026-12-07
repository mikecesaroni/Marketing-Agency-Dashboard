-- Onboarding board: one stage per client, and a log when it changes.
--
-- The stage itself is worked out in src/lib/onboardingStage.js from signals
-- the CRM already stores (the form stamps, the GoHighLevel setup, the access
-- tracker, ready for ads, a live channel, the Drive folder). This file only
-- stores two things that did not exist:
--
--   client_onboarding_overrides   a staff stage, with the reason
--   client_onboarding_events      the log: automatic moves and overrides
--
-- Client update emails and texts (U1–U8) stay off. The switch is
-- app_settings.client_updates_enabled, inserted here as off, and only if
-- nobody has set it already. Turning it on does not send anything. The
-- board's Send reminder only copies a message.
--
-- Additive. Nothing is dropped, renamed or rewritten. Safe to run again.
-- Existing clients are not updated by this file.
--
-- HOW TO RUN: Supabase SQL editor, this whole file, once. The site deploys
-- on merge. The board still lists clients before this file is run; saving
-- an override needs these tables.

-- 1. The stage a person set, and why. One row per client. Clearing it
--    returns the board to the automatic stage.
create table if not exists public.client_onboarding_overrides (
  client_id uuid primary key references public.clients(id) on delete cascade,
  stage text not null,
  reason text not null,
  actor text,
  set_at timestamptz not null default now(),
  constraint client_onboarding_overrides_stage check (
    stage in (
      'link_sent', 'paid', 'form_in_progress', 'form_done', 'building',
      'call_booked', 'ghl_ready', 'access_call_done', 'access_verified',
      'ready_for_ads', 'launched', 'on_hold'
    )
  ),
  constraint client_onboarding_overrides_reason check (char_length(btrim(reason)) >= 3 and char_length(reason) <= 500),
  constraint client_onboarding_overrides_no_secret check (not public.call_sheet_rejects_secret(reason))
);

comment on table public.client_onboarding_overrides is
  'A stage a teammate set by hand, with the reason. The board shows this until it is cleared. Not a password, PIN or code.';

-- 2. Every move, automatic or by a person. Days in stage are read from the
--    latest automatic row for the stage on screen.
create table if not exists public.client_onboarding_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  stage text not null,
  at timestamptz not null default now(),
  source text not null,
  reason text,
  actor text,
  constraint client_onboarding_events_stage check (
    stage in (
      'link_sent', 'paid', 'form_in_progress', 'form_done', 'building',
      'call_booked', 'ghl_ready', 'access_call_done', 'access_verified',
      'ready_for_ads', 'launched', 'on_hold'
    )
  ),
  constraint client_onboarding_events_source check (source in ('auto', 'override')),
  constraint client_onboarding_events_no_secret check (
    not public.call_sheet_rejects_secret(reason)
    and not public.call_sheet_rejects_secret(actor)
  )
);

comment on table public.client_onboarding_events is
  'When a client entered a stage. source auto is the signal; source override is a person, with the reason. Nothing here is sent to the client.';

create index if not exists client_onboarding_events_client_idx
  on public.client_onboarding_events (client_id, at desc);

-- 3. Staff only. The anon key cannot see or write these. A client token
--    page does not read them.
alter table public.client_onboarding_overrides enable row level security;
alter table public.client_onboarding_events enable row level security;

revoke all on table public.client_onboarding_overrides from public, anon;
revoke all on table public.client_onboarding_events from public, anon;

grant select, insert, update, delete on table public.client_onboarding_overrides to authenticated;
grant select, insert, update, delete on table public.client_onboarding_events to authenticated;

drop policy if exists staff_all on public.client_onboarding_overrides;
create policy staff_all on public.client_onboarding_overrides
  for all to authenticated using (true) with check (true);

drop policy if exists staff_all on public.client_onboarding_events;
create policy staff_all on public.client_onboarding_events
  for all to authenticated using (true) with check (true);

revoke truncate, references, trigger on table public.client_onboarding_overrides from authenticated, anon;
revoke truncate, references, trigger on table public.client_onboarding_events from authenticated, anon;

-- 4. Client-facing updates stay off until someone sets this to on.
--    On does not send. Send reminder still only copies a message.
insert into public.app_settings (key, value)
values ('client_updates_enabled', 'off')
on conflict (key) do nothing;
