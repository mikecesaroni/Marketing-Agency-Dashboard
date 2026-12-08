-- Local Services on its own weekly line (2026-12-08).
--
-- The nightly google-daily-sync used to roll every campaign, Local Services
-- included, into weekly_kpis channel 'Google Search', and the client portal
-- read that whole table as Google. Hand-logged LSA weeks live on channel
-- 'LSA'. This file lets the sync write channel 'LSA Synced' beside them, and
-- teaches the client portal to keep Local Services out of the Google totals.
--
-- Nothing here deletes or rewrites a row. Hand-logged LSA weeks stay. Older
-- Google Search weeks stay as they are until the sync rewrites the weeks
-- inside its window (14 days each night, up to 90 from Sync Google). That
-- rewrite is an upsert of rows the sync already owns (notes 'Synced from
-- Google Ads'), and it is safe to run again.
--
-- Run this whole file in the SQL editor after supabase/lsa.sql and
-- supabase/client-dashboard.sql. Safe to run more than once.
--
-- The portal's LSA card is built from the campaign days and the lead rows
-- already stored (the same numbers the LSA report uses), one week at a time.
-- A hand-logged week is used only when that week has no synced Local Services
-- day and no lead. Google day totals, the Google ads on the portal, and the
-- month tracker skip Local Services campaigns so those dollars are not counted
-- twice.

alter table public.weekly_kpis drop constraint if exists weekly_kpis_channel_check;
alter table public.weekly_kpis add constraint weekly_kpis_channel_check
  check (channel in ('Meta', 'LSA', 'LSA Synced', 'Google Search'));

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
    select date, sum(spend) as spend, sum(leads) as leads, sum(impressions) as impressions, sum(clicks) as clicks
    from public.ad_daily
    where client_id = (select id from c) and date >= current_date - 180
    group by date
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
  d as (
    select coalesce(m.date, g.date) as date,
      coalesce(m.spend, 0) as meta_spend, coalesce(m.leads, 0) as meta_leads, coalesce(m.impressions, 0) as meta_impressions, coalesce(m.clicks, 0) as meta_clicks,
      coalesce(g.spend, 0) as google_spend, coalesce(g.leads, 0) as google_leads, coalesce(g.impressions, 0) as google_impressions, coalesce(g.clicks, 0) as google_clicks
    from m full join g on m.date = g.date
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
    select date_trunc('month', x.date::timestamp)::date as month, sum(x.spend) as spend, sum(x.leads) as leads
    from (
      select date, spend, leads::numeric as leads
      from public.ad_daily
      where client_id = (select id from c)
      union all
      select date, cost, conversions
      from public.google_campaign_daily
      where client_id = (select id from c)
        and not public.is_lsa_campaign(campaign_type, campaign_name)
      union all
      select g.date, g.cost,
        case when (select n from lead_count) > 0 then 0::numeric else g.conversions end
      from public.google_campaign_daily g
      where g.client_id = (select id from c)
        and public.is_lsa_campaign(g.campaign_type, g.campaign_name)
      union all
      select l.created_date, 0::numeric, 1::numeric
      from public.lsa_leads l
      where l.client_id = (select id from c)
        and (select n from lead_count) > 0
      union all
      select h.week_of, h.spend, h.leads
      from lsa_hand h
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
      coalesce(mo.spend, 0) as spend, coalesce(mo.leads, 0) as leads,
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
