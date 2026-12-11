-- Bot hands: letting a Bot act on its own, inside limits, with a record.
--
-- 2026-12-04: "I want Grok to have full access to do anything possible in
-- the CRM and ad accounts."
--
-- Until now a Bot could read, propose and hand out tasks, and a person made
-- every change (supabase/bot-door.sql). This adds a switch on each key. With
-- it on, the door carries out what that Bot asks for, there and then: pause
-- an ad, turn one on, move a budget, publish an ad. The change is still made
-- by the CRM, through the same functions a person's click uses. A Bot never
-- signs in to Meta or Google and never holds their keys.
--
-- What keeps that safe:
--
--   THE SWITCH IS OFF until an admin turns it on, per key, on the Team page.
--   Off again, or the key shut, and the Bot is back to proposing at once.
--
--   LIMITS on the key, which the door holds every change to:
--     max_budget     the highest daily budget, in dollars, a Bot may set or
--                    switch on (one ad set or campaign)
--     max_raise_pct  how far up one change may move a budget, in percent
--     max_per_day    how many changes that Bot may make in a day
--   Taking a budget down, and pausing, are never limited: they only ever
--   spend less.
--
--   A RECORD of every change in bot_actions, with what it was before, so a
--   person can see it on the Team page and put it back.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

alter table public.bot_keys add column if not exists can_act boolean not null default false;
alter table public.bot_keys add column if not exists act_limits jsonb not null default '{}'::jsonb;
-- Who turned it on, and when.
alter table public.bot_keys add column if not exists can_act_by text;
alter table public.bot_keys add column if not exists can_act_at timestamptz;

create table if not exists public.bot_actions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  -- The name on the key that did it.
  bot text not null,
  -- pause, turn_on, set_budget, publish
  kind text not null,
  -- ad, adset or campaign
  level text,
  object_id text,
  object_name text,
  -- What it was, and what it is now: { status } or { daily_budget } in dollars.
  before jsonb not null default '{}'::jsonb,
  after jsonb not null default '{}'::jsonb,
  -- What was done, in the CRM's words.
  summary text not null,
  -- The Bot's reason, in its own words.
  why text,
  status text not null default 'done' check (status in ('done', 'failed', 'undone')),
  -- What Meta said when it refused, or what the undo did.
  result text,
  undone_by text,
  undone_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists bot_actions_created_idx on public.bot_actions (created_at desc);
create index if not exists bot_actions_bot_day_idx on public.bot_actions (bot, created_at desc);

alter table public.bot_actions enable row level security;

do $$
begin
  -- The team reads what a Bot did, and marks one put back. Only the door adds one.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_actions' and policyname = 'bot_actions_read') then
    create policy bot_actions_read on public.bot_actions for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_actions' and policyname = 'bot_actions_undo') then
    create policy bot_actions_undo on public.bot_actions for update to authenticated using (true) with check (true);
  end if;
end $$;

-- Turns a Bot's hands on or off and sets its limits. Only an admin, and only
-- on a key that is open. A limit left out keeps the value it had, or takes
-- the usual one.
create or replace function public.bot_hands_set(
  p_id uuid,
  p_on boolean,
  p_max_budget numeric default null,
  p_max_raise_pct integer default null,
  p_max_per_day integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  v_budget numeric;
  v_raise integer;
  v_day integer;
  v_limits jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change what a Bot may do.';
  end if;
  select b.id, b.act_limits, b.revoked_at into k from public.bot_keys b where b.id = p_id;
  if k.id is null or k.revoked_at is not null then
    raise exception 'That Bot key is not open.';
  end if;
  v_budget := coalesce(p_max_budget, nullif(k.act_limits->>'max_budget', '')::numeric, 100);
  v_raise := coalesce(p_max_raise_pct, nullif(k.act_limits->>'max_raise_pct', '')::integer, 20);
  v_day := coalesce(p_max_per_day, nullif(k.act_limits->>'max_per_day', '')::integer, 40);
  if v_budget < 1 or v_budget > 5000 then
    raise exception 'The highest daily budget has to be between $1 and $5,000.';
  end if;
  if v_raise < 1 or v_raise > 100 then
    raise exception 'The most a budget can go up at once has to be between 1 and 100 percent.';
  end if;
  -- 100000 is "No daily limit" on the Team page (2026-12-11).
  if v_day < 1 or v_day > 100000 then
    raise exception 'Changes a day has to be a whole number, at least 1. Tick No daily limit for no cap.';
  end if;
  v_limits := jsonb_build_object('max_budget', v_budget, 'max_raise_pct', v_raise, 'max_per_day', v_day);
  -- Turned on, the limits are set and what else the key may do is kept.
  -- Turned off, everything it was allowed goes with it, so turning it on
  -- again later starts from the usual.
  update public.bot_keys
     set can_act = coalesce(p_on, false),
         act_limits = case when coalesce(p_on, false) then coalesce(act_limits, '{}'::jsonb) || v_limits else v_limits end,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return jsonb_build_object('can_act', coalesce(p_on, false), 'limits', v_limits);
end $$;
revoke all on function public.bot_hands_set(uuid, boolean, numeric, integer, integer) from public, anon;
grant execute on function public.bot_hands_set(uuid, boolean, numeric, integer, integer) to authenticated;

-- 2026-12-04, later the same day: "Two more things we need opened up, with
-- the same kind of limits and undo log": changes in Google Ads, and trial ad
-- sets on Meta. When an admin turned a key's hands on, the screen said those
-- two stayed with a person. So each is its own tick on the key, off until an
-- admin puts it on, and only on a key whose hands are on.
--
--   google            may change Google Ads through the door: pause and turn
--                     on campaigns and ad groups, move a campaign's budget
--                     inside the limits above, block a search term the CRM
--                     lists
--   adsets            may start a trial ad set on Meta: a copy of one the
--                     client already runs, with some of its ads
--   max_adset_budget  the most a new ad set may spend a day, in dollars
--   max_adsets_week   how many new ad sets one client may get in a week

-- Which ad platform a change was made on.
alter table public.bot_actions add column if not exists platform text not null default 'meta';

create or replace function public.bot_powers_set(
  p_id uuid,
  p_google boolean,
  p_adsets boolean,
  p_max_adset_budget numeric default null,
  p_max_adsets_week integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  v_budget numeric;
  v_week integer;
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
    raise exception 'Let this Bot act on its own first. These are extras on top of that.';
  end if;
  v_budget := coalesce(p_max_adset_budget, nullif(k.act_limits->>'max_adset_budget', '')::numeric, 30);
  v_week := coalesce(p_max_adsets_week, nullif(k.act_limits->>'max_adsets_week', '')::integer, 2);
  if v_budget < 1 or v_budget > 500 then
    raise exception 'The most a new ad set may spend a day has to be between $1 and $500.';
  end if;
  if v_week < 1 or v_week > 20 then
    raise exception 'New ad sets per client a week has to be between 1 and 20.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('google', coalesce(p_google, false), 'adsets', coalesce(p_adsets, false), 'max_adset_budget', v_budget, 'max_adsets_week', v_week);
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;
revoke all on function public.bot_powers_set(uuid, boolean, boolean, numeric, integer) from public, anon;
grant execute on function public.bot_powers_set(uuid, boolean, boolean, numeric, integer) to authenticated;
