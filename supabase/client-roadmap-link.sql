-- The Roadmap tab of the client's one link (/roadmap/<token>).
--
-- The page shows the same 90-day plan as the PDF. The plan is not stored.
-- This function returns only the inputs buildRoadmap() prints for a client:
-- the public checkup answers, the short text the steps quote, and whether
-- they have an offer or a busy season. It does not return the monthly fee
-- (the tier is resolved here), team-only checkup answers, notes, or any
-- other client's row.
--
-- The token is the credential, the same check as client_dashboard_load.
-- A paused client can still open it. An archived client cannot. No new
-- table policy: the tables stay closed, and anon only gets this function.
--
-- client_link_name learns the roadmap kind so a Slack preview can say the
-- business name and nothing else. This is the whole definition from now on
-- (it was last written in client-revenue-tab.sql).
--
-- Run this whole file in the SQL editor. Safe to re-run.

create or replace function public.client_roadmap_load(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select id, name, foundation, tier, monthly_fee
    from clients
    where dashboard_token = p_token and length(p_token) >= 20 and archived = false
    limit 1
  ),
  i as (
    select business_name, reviews_count, reviews_star_rating, most_profitable_service,
           service_area, service_radius_miles, industry_trade, target_cities,
           current_offers_guarantees, busy_season, main_goal, checkup
    from onboarding_intake
    where client_id = (select id from c)
    limit 1
  )
  select (
    select jsonb_build_object(
      'client', jsonb_build_object(
        'name', c.name,
        'foundation', coalesce(c.foundation, false),
        'tier', case
          when c.foundation is true then 0
          when c.tier in (1, 2, 3) then c.tier::int
          when c.monthly_fee is not null and abs(c.monthly_fee - 1500) <= 100 then 1
          when c.monthly_fee is not null and abs(c.monthly_fee - 2500) <= 100 then 2
          when c.monthly_fee is not null and abs(c.monthly_fee - 3500) <= 100 then 3
          else 0
        end
      ),
      'intake', jsonb_build_object(
        'business_name', left(btrim(coalesce(i.business_name, '')), 200),
        'reviews_count', left(btrim(coalesce(i.reviews_count::text, '')), 40),
        'reviews_star_rating', left(btrim(coalesce(i.reviews_star_rating::text, '')), 40),
        'most_profitable_service', left(btrim(coalesce(i.most_profitable_service, '')), 200),
        'service_area', left(btrim(coalesce(i.service_area, '')), 200),
        'service_radius_miles', left(btrim(coalesce(i.service_radius_miles::text, '')), 40),
        'industry_trade', left(btrim(coalesce(i.industry_trade, '')), 200),
        'target_cities', left(btrim(coalesce(i.target_cities, '')), 200),
        'main_goal', left(btrim(coalesce(i.main_goal, '')), 200),
        'has_offer', nullif(btrim(coalesce(i.current_offers_guarantees, '')), '') is not null,
        'has_busy_season', nullif(btrim(coalesce(i.busy_season, '')), '') is not null,
        'checkup', coalesce((
          select jsonb_object_agg(e.key, e.value)
          from jsonb_each(coalesce(i.checkup, '{}'::jsonb)) e
          where e.key = any (array[
            'job_value', 'gbp', 'review_ask', 'review_reply', 'gbp_upkeep', 'maps_rank', 'lsa', 'google_ads', 'listings', 'seo',
            'site', 'site_has', 'site_tracking', 'accounts', 'socials', 'meta_ads', 'content', 'on_camera',
            'phone_line', 'missed_call', 'after_hours', 'call_booking', 'reply_speed', 'inbox', 'follow_up', 'estimate_chase', 'crm',
            'past_list', 'past_touch', 'leads_now', 'close_rate', 'print', 'top_goal'
          ]::text[])
        ), '{}'::jsonb)
      ),
      'start', coalesce(
        sent.day,
        submitted.day,
        (timezone('America/New_York', now()))::date
      )::text,
      'generated_at', sent.at
    )
    from c
    left join i on true
    left join lateral (
      select created_at as at,
             (created_at at time zone 'America/New_York')::date as day
      from roadmap_emails
      where client_id = c.id and status = 'sent'
      order by created_at desc
      limit 1
    ) sent on true
    left join lateral (
      select (intake_submitted_at at time zone 'America/New_York')::date as day
      from onboarding_links
      where client_id = c.id and intake_submitted_at is not null
      order by intake_submitted_at asc
      limit 1
    ) submitted on true
  );
$$;

revoke all on function public.client_roadmap_load(text) from public;
grant execute on function public.client_roadmap_load(text) to anon, authenticated;

create or replace function public.client_link_name(p_kind text, p_token text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_kind in ('dashboard', 'scripts', 'videos', 'pay', 'revenue', 'roadmap') then (select name from clients where dashboard_token = p_token and archived = false and length(p_token) >= 20 limit 1)
    when p_kind = 'report' then (select c.name from weekly_reports w join clients c on c.id = w.client_id where w.token = p_token and length(p_token) >= 20 limit 1)
    when p_kind = 'join' then (select business_name from client_signups where token = p_token and revoked = false and length(p_token) >= 20 limit 1)
    else null
  end;
$$;

revoke all on function public.client_link_name(text, text) from public;
grant execute on function public.client_link_name(text, text) to anon, authenticated;
