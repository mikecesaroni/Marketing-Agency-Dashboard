-- Phone calls as leads (2026-12-11).
--
-- A call counts on top of form leads. Google Ads "calls from ads" were not
-- in the CRM at all (51 calls from Nov 27 to Dec 11, none of them a lead
-- here). HighLevel inbound calls were almost all someone who already filled
-- in a form calling back, so those are stored and then left out when the
-- contact already existed. Meta taps and Meta call-ad calls are already
-- stored on ad_daily.contacts and ad_daily.call_ad_calls
-- (supabase/ad-daily-contacts.sql). This file reads those columns and does
-- not add them. Call taps (contacts) are not leads. Meta call-ad calls are,
-- the same as a qualified call. Meta sends no phone number and no duration,
-- so a call-ad call cannot be deduped by phone. A zero is a real zero.
--
-- Run this whole file in the SQL editor after supabase/lsa-weekly-kpis.sql
-- and supabase/ad-daily-contacts.sql. Safe to run more than once. It does
-- not delete a row.

-- One row per call HighLevel or Google actually reported.
create table if not exists public.call_leads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  source text not null,
  occurred_at timestamptz not null,
  caller_phone_e164 text,
  caller_area_code text,
  duration_sec integer,
  status text not null,
  direction text,
  external_id text not null,
  tally integer not null default 1,
  counts_as_lead boolean not null default false,
  skip_reason text,
  label text,
  synced_at timestamptz not null default now(),
  constraint call_leads_source check (source in ('ghl', 'google_ads')),
  constraint call_leads_tally check (tally > 0),
  constraint call_leads_duration check (duration_sec is null or duration_sec >= 0),
  constraint call_leads_external unique (source, external_id)
);
create index if not exists call_leads_client_when_idx on public.call_leads (client_id, occurred_at desc);
create index if not exists call_leads_counted_idx on public.call_leads (client_id, occurred_at desc) where counts_as_lead;
create index if not exists call_leads_phone_idx on public.call_leads (client_id, caller_phone_e164) where caller_phone_e164 is not null;

alter table public.call_leads enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'call_leads' and policyname = 'call_leads_read') then
    create policy call_leads_read on public.call_leads for select to authenticated using (true);
  end if;
end $$;
revoke all on public.call_leads from public, anon;
grant select on public.call_leads to authenticated;

-- Where the last pull of each source landed. calls_source is
-- connected, no_phone, no_location, no_account, not_connected or error.
-- no_phone is a location with LC Phone and no number, or no LC Phone at
-- all. It is not a failure. No token is stored here.
create table if not exists public.call_sync_state (
  client_id uuid not null references public.clients(id) on delete cascade,
  source text not null,
  calls_source text not null,
  backfilled_at timestamptz,
  last_synced_at timestamptz,
  last_error text,
  primary key (client_id, source),
  constraint call_sync_state_source check (source in ('ghl', 'google_ads', 'meta'))
);
alter table public.call_sync_state enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'call_sync_state' and policyname = 'call_sync_state_read') then
    create policy call_sync_state_read on public.call_sync_state for select to authenticated using (true);
  end if;
end $$;
revoke all on public.call_sync_state from public, anon;
grant select on public.call_sync_state to authenticated;

-- A sub-account private integration token, when the agency token cannot
-- read that location. The service role writes it through
-- ghl_location_token_set. Nobody signed in can read the token: no policy,
-- and the grants are revoked. Force row level security so a table owner
-- that does not bypass it cannot read past an empty policy either.
create table if not exists public.ghl_location_tokens (
  location_id text primary key,
  client_id uuid references public.clients(id) on delete cascade,
  token text not null,
  updated_at timestamptz not null default now(),
  constraint ghl_location_tokens_location check (location_id ~ '^[A-Za-z0-9]{8,40}$'),
  constraint ghl_location_tokens_token check (char_length(token) between 20 and 2000 and token !~ '[[:space:]]')
);
alter table public.ghl_location_tokens enable row level security;
alter table public.ghl_location_tokens force row level security;
revoke all on public.ghl_location_tokens from public, anon, authenticated;

create or replace function public.ghl_location_token_set(p_client_id uuid, p_location_id text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location text := btrim(coalesce(p_location_id, ''));
  v_token text := btrim(coalesce(p_token, ''));
begin
  if not public.is_admin() then
    raise exception 'Only an admin can save a HighLevel location token.';
  end if;
  if p_client_id is null or not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'That client was not found.';
  end if;
  if v_location !~ '^[A-Za-z0-9]{8,40}$' then
    raise exception 'location_id should be the sub-account id from HighLevel, 8 to 40 letters and numbers.';
  end if;
  if char_length(v_token) < 20 or char_length(v_token) > 2000 or v_token ~ '[[:space:]]' then
    raise exception 'That does not look like a HighLevel private integration token.';
  end if;
  insert into public.ghl_location_tokens as t (location_id, client_id, token, updated_at)
  values (v_location, p_client_id, v_token, now())
  on conflict (location_id) do update
    set client_id = excluded.client_id, token = excluded.token, updated_at = now();
  return jsonb_build_object('saved', true, 'location_id', v_location, 'client_id', p_client_id);
end;
$$;

revoke all on function public.ghl_location_token_set(uuid, text, text) from public, anon;
grant execute on function public.ghl_location_token_set(uuid, text, text) to authenticated;

-- Whether a token is saved, and when. The token itself is not selected.
-- Admin only. The table stays unreadable: this does not add a policy.
create or replace function public.ghl_location_token_status(p_client_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_location text;
  v_updated timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can see whether a HighLevel location token is saved.';
  end if;
  select location_id, updated_at into v_location, v_updated
  from public.ghl_location_tokens
  where client_id = p_client_id
  order by updated_at desc
  limit 1;
  if v_location is null then
    return jsonb_build_object('token_set', false, 'location_id', null, 'updated_at', null);
  end if;
  return jsonb_build_object('token_set', true, 'location_id', v_location, 'updated_at', v_updated);
end;
$$;

revoke all on function public.ghl_location_token_status(uuid) from public, anon;
grant execute on function public.ghl_location_token_status(uuid) to authenticated;

-- The client dashboard. Same as lsa-weekly-kpis.sql, plus call counts on
-- each day and in the month tracker. A call's phone number is not returned.

create or replace function public.client_dashboard_load(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select id, name, industry, market, meta_ad_account_id, google_ads_customer_id
    from public.clients
    where dashboard_token = p_token and length(p_token) >= 20 and archived = false
    limit 1
  ),
  -- Any lead record at all: the card and the months count those, not the
  -- campaign's conversions (the same rule as the LSA report).
  lead_count as (
    select count(*)::numeric as n
    from public.lsa_leads
    where client_id = (select id from c)
  ),
  -- Weeks that already have synced Local Services worth showing, so a
  -- hand-logged week for the same Monday is left out. A campaign day with
  -- no spend and no conversions does not count: the sync writes no weekly
  -- row for that week, and the hand-logged number stays. Conversions count
  -- only when the client has no lead records.
  synced_weeks as (
    select distinct (date_trunc('week', g.date::timestamp))::date as week_of
    from public.google_campaign_daily g
    where g.client_id = (select id from c)
      and public.is_lsa_campaign(g.campaign_type, g.campaign_name)
      and (
        coalesce(g.cost, 0) <> 0
        or ((select n from lead_count) = 0 and coalesce(g.conversions, 0) <> 0)
      )
    union
    select distinct (date_trunc('week', l.created_date::timestamp))::date
    from public.lsa_leads l
    where l.client_id = (select id from c)
  ),
  m as (
    select date, sum(spend) as spend, sum(leads) as leads, sum(impressions) as impressions, sum(clicks) as clicks,
      sum(coalesce(contacts, 0)) as contacts, sum(coalesce(call_ad_calls, 0)) as call_ad_calls
    from public.ad_daily
    where client_id = (select id from c) and date >= current_date - 180
    group by date
  ),
  -- Qualified calls only. Phones stay in call_leads; this function returns counts.
  calls as (
    select (occurred_at at time zone 'America/New_York')::date as date,
      coalesce(sum(tally) filter (where source = 'google_ads'), 0)::numeric as call_google,
      coalesce(sum(tally) filter (where source = 'ghl'), 0)::numeric as call_ghl
    from public.call_leads
    where client_id = (select id from c)
      and counts_as_lead
      and occurred_at >= (current_date - 180)
    group by 1
  ),
  -- Google Search only. Local Services campaigns are the LSA card.
  g as (
    select date, sum(cost) as spend, sum(conversions) as leads, sum(impressions) as impressions, sum(clicks) as clicks
    from public.google_campaign_daily
    where client_id = (select id from c)
      and date >= current_date - 180
      and not public.is_lsa_campaign(campaign_type, campaign_name)
    group by date
  ),
  day_keys as (
    select date from m
    union
    select date from g
    union
    select date from calls
  ),
  d as (
    select k.date,
      coalesce(m.spend, 0) as meta_spend, coalesce(m.leads, 0) as meta_leads, coalesce(m.impressions, 0) as meta_impressions, coalesce(m.clicks, 0) as meta_clicks,
      coalesce(m.contacts, 0) as meta_contacts, coalesce(m.call_ad_calls, 0) as call_ad_calls,
      coalesce(g.spend, 0) as google_spend, coalesce(g.leads, 0) as google_leads, coalesce(g.impressions, 0) as google_impressions, coalesce(g.clicks, 0) as google_clicks,
      coalesce(calls.call_google, 0) as call_google, coalesce(calls.call_ghl, 0) as call_ghl
    from day_keys k
    left join m on m.date = k.date
    left join g on g.date = k.date
    left join calls on calls.date = k.date
  ),
  r as (
    select ad_id as key, ad_name as name, 'meta' as channel, date, spend, leads::numeric as leads, impressions, clicks
    from public.ad_daily
    where client_id = (select id from c) and date >= current_date - 89
    union all
    select campaign_id, campaign_name, 'google', date, cost, conversions, impressions, clicks
    from public.google_campaign_daily
    where client_id = (select id from c)
      and date >= current_date - 89
      and not public.is_lsa_campaign(campaign_type, campaign_name)
  ),
  first as (
    select ad_id as key, 'meta' as channel, min(date) as first_day
    from public.ad_daily where client_id = (select id from c) group by ad_id
    union all
    select campaign_id, 'google', min(date)
    from public.google_campaign_daily
    where client_id = (select id from c)
      and not public.is_lsa_campaign(campaign_type, campaign_name)
    group by campaign_id
  ),
  ads as (
    select r.key, max(r.name) as name, r.channel, win.w,
      sum(r.spend) as spend, sum(r.leads) as leads, sum(r.impressions) as impressions, sum(r.clicks) as clicks,
      coalesce(
        (select min(p.created_at)::date from public.published_ads p where p.client_id = (select id from c) and p.ad_id = r.key),
        (select f.first_day from first f where f.key = r.key and f.channel = r.channel limit 1)
      ) as published_on
    from r cross join (values (7), (30), (90)) as win(w)
    where r.date >= current_date - (win.w - 1)
    group by r.key, r.channel, win.w
  ),
  w as (
    select week_start, week_end, token, status,
      coalesce((model->'totals'->>'spend')::numeric, 0) as spend,
      coalesce((model->'totals'->>'leads')::numeric, 0) as leads,
      coalesce((model->'totals'->>'cpl')::numeric, 0) as cpl,
      jobs_booked, revenue, answered_at
    from public.weekly_reports
    where client_id = (select id from c) and status in ('sent', 'ready')
    order by week_start desc
    limit 16
  ),
  lsa_synced as (
    select (date_trunc('week', x.day::timestamp))::date as week_of,
      sum(x.spend) as spend,
      sum(x.leads) as leads,
      'synced'::text as source
    from (
      select g.date as day,
        g.cost as spend,
        case when (select n from lead_count) > 0 then 0::numeric else g.conversions end as leads
      from public.google_campaign_daily g
      where g.client_id = (select id from c)
        and public.is_lsa_campaign(g.campaign_type, g.campaign_name)
      union all
      select l.created_date, 0::numeric, 1::numeric
      from public.lsa_leads l
      where l.client_id = (select id from c)
        and (select n from lead_count) > 0
    ) x
    group by 1
  ),
  lsa_hand as (
    select k.week_of, k.ad_spend as spend, k.leads::numeric as leads, 'hand'::text as source
    from public.weekly_kpis k
    where k.client_id = (select id from c)
      and k.channel = 'LSA'
      and not exists (select 1 from synced_weeks s where s.week_of = k.week_of)
  ),
  lsa as (
    select week_of, spend, leads, source from lsa_synced
    where week_of >= current_date - 180
      and (coalesce(spend, 0) <> 0 or coalesce(leads, 0) <> 0)
    union all
    select week_of, spend, leads, source from lsa_hand
    where week_of >= current_date - 180
  ),
  mo as (
    select date_trunc('month', x.date::timestamp)::date as month, sum(x.spend) as spend, sum(x.leads) as leads, sum(x.taps) as taps
    from (
      select date, spend, leads::numeric as leads, 0::numeric as taps
      from public.ad_daily
      where client_id = (select id from c)
      union all
      select date, cost, conversions, 0::numeric
      from public.google_campaign_daily
      where client_id = (select id from c)
        and not public.is_lsa_campaign(campaign_type, campaign_name)
      union all
      select g.date, g.cost,
        case when (select n from lead_count) > 0 then 0::numeric else g.conversions end,
        0::numeric
      from public.google_campaign_daily g
      where g.client_id = (select id from c)
        and public.is_lsa_campaign(g.campaign_type, g.campaign_name)
      union all
      select l.created_date, 0::numeric, 1::numeric, 0::numeric
      from public.lsa_leads l
      where l.client_id = (select id from c)
        and (select n from lead_count) > 0
      union all
      select h.week_of, h.spend, h.leads, 0::numeric
      from lsa_hand h
      union all
      select date, 0::numeric, coalesce(call_ad_calls, 0)::numeric, 0::numeric
      from public.ad_daily
      where client_id = (select id from c)
      union all
      select date, 0::numeric, 0::numeric, coalesce(contacts, 0)::numeric
      from public.ad_daily
      where client_id = (select id from c)
      union all
      select (occurred_at at time zone 'America/New_York')::date, 0::numeric, tally::numeric, 0::numeric
      from public.call_leads
      where client_id = (select id from c) and counts_as_lead
    ) x
    group by 1
  ),
  rev as (
    select month, jobs, revenue from public.client_revenue_months where client_id = (select id from c)
  ),
  wk as (
    select date_trunc('month', week_start::timestamp)::date as month, sum(coalesce(jobs_booked, 0)) as jobs, sum(coalesce(revenue, 0)) as revenue
    from public.weekly_reports
    where client_id = (select id from c) and answered_at is not null
    group by 1
  ),
  months as (
    select k.month,
      coalesce(mo.spend, 0) as spend, coalesce(mo.leads, 0) as leads, coalesce(mo.taps, 0) as taps,
      coalesce(rev.jobs, wk.jobs) as jobs, coalesce(rev.revenue, wk.revenue) as revenue,
      case when rev.month is not null then 'month' when wk.month is not null then 'weeks' end as source
    from (select month from mo union select month from rev union select month from wk) k
    left join mo on mo.month = k.month
    left join rev on rev.month = k.month
    left join wk on wk.month = k.month
  )
  select case when (select id from c) is null then null else jsonb_build_object(
    'client', (select jsonb_build_object('name', name, 'industry', industry, 'market', market) from c),
    'channels', (select jsonb_build_object('meta', meta_ad_account_id is not null, 'google', google_ads_customer_id is not null) from c),
    'avg_job_value', (select average_job_value from public.onboarding_intake where client_id = (select id from c) limit 1),
    'generated_at', now(),
    'last_day', (select max(date) from d where meta_spend > 0 or google_spend > 0),
    'first_day', (select min(date) from d where meta_spend > 0 or google_spend > 0),
    'days', coalesce((select jsonb_agg(to_jsonb(d) order by d.date) from d), '[]'::jsonb),
    'ads', coalesce((select jsonb_agg(to_jsonb(ads)) from ads), '[]'::jsonb),
    'weeks', coalesce((select jsonb_agg(to_jsonb(w) order by w.week_start desc) from w), '[]'::jsonb),
    'lsa', coalesce((select jsonb_agg(to_jsonb(lsa) order by lsa.week_of) from lsa), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(to_jsonb(months) order by months.month desc) from months), '[]'::jsonb)
  ) end;
$$;

revoke all on function public.client_dashboard_load(text) from public;
grant execute on function public.client_dashboard_load(text) to anon, authenticated;
